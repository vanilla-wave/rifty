import { type Page, expect, test } from '@playwright/test';
import {
  bootOwner,
  closeOwner,
  execLine,
  gotoHarness,
  sealedWorkbenchFixtureUrl,
} from './fixtures.ts';
import { installOwnerFrameTap } from './owner-reaction-scope-tap.ts';

// A guest write burst reaches the owner's page reactions (Project VFS state frame,
// SCM refresh) only when it can change what that reaction reads. Counted at the
// page boundary: 100 guest writes per row.
const N = 100;
const STATE = 'workbench:project-vfs-state';
const HEALTH = 'workbench:playground-session-tools-operational-health';
const SCM = 'workbench:playground-session-tools-scm-snapshot';
const ROOT = '/scratch';

const SCRIPT = `const fs = require('fs');
const [dir, n, mode] = process.argv.slice(2);
if (mode === 'setup') fs.mkdirSync(dir, { recursive: true });
else if (mode === 'same') for (let i = 0; i < +n; i++) fs.writeFileSync(dir, 'v' + i);
else for (let i = 0; i < +n; i++) fs.writeFileSync(dir + '/f' + i + '.txt', 'x' + i);
if (mode === 'then') fs.writeFileSync('after.txt', 'after');
`;

interface Burst {
  readonly publications: number;
  readonly scmRefreshes: number;
  readonly scmSnapshots: number;
  /** The last published frame differs from the pre-burst one (revisions excluded). */
  readonly frameChanged: boolean;
  /** The page's SCM answer after automatic refresh equals an explicit refresh. */
  readonly scmFinalIsTruth: boolean;
  /** The page's Files mirror equals the owner's tree read by the guest. */
  readonly filesFinalIsTruth: boolean;
  readonly scmChanges: { readonly before: number; readonly after: number };
}

type Fixture = {
  currentProject(): {
    files: {
      snapshot(): { entries: readonly { path: string; kind: string }[] };
      writeFile(
        path: string,
        data: Uint8Array,
        options: { expectedVersion: string | null },
      ): Promise<unknown>;
      readFile(path: string): Promise<{ version: string }>;
      remove(path: string, options: { expectedVersion: string }): Promise<void>;
    };
  };
  currentSessionTools(): {
    scm: {
      snapshot(): { changes: readonly unknown[] };
      refresh(): Promise<{ changes: readonly unknown[] }>;
      stage(path: string): Promise<void>;
      commit(message: string): Promise<string>;
    };
    awaitDurability(): Promise<void>;
  };
};

/** One named page-side operation on the sealed fixture (no code crosses the boundary). */
async function op<T>(page: Page, name: string, input: Record<string, string> = {}): Promise<T> {
  return page.evaluate(
    async ({ fixtureUrl, name, input }) => {
      const f = (await import(/* @vite-ignore */ fixtureUrl)) as Fixture;
      const files = () => f.currentProject().files;
      const tools = () => f.currentSessionTools();
      const versionOf = async (path: string): Promise<string | null> => {
        try {
          return (await files().readFile(path)).version;
        } catch {
          return null;
        }
      };
      switch (name) {
        case 'settle':
          await tools().awaitDurability();
          await tools().awaitDurability();
          return null;
        case 'scm-changes':
          return tools().scm.snapshot().changes.length;
        case 'scm-final': {
          const automatic = JSON.stringify(tools().scm.snapshot());
          const explicit = await tools().scm.refresh();
          return { same: automatic === JSON.stringify(explicit), after: explicit.changes.length };
        }
        case 'mirror':
          return files()
            .snapshot()
            .entries.map((entry) => (entry.kind === 'dir' ? `${entry.path}/` : entry.path))
            .sort();
        case 'write':
          await files().writeFile(input.path as string, new TextEncoder().encode(input.text), {
            expectedVersion: await versionOf(input.path as string),
          });
          return null;
        case 'remove':
          await files().remove(input.path as string, {
            expectedVersion: (await versionOf(input.path as string)) as string,
          });
          return null;
        case 'commit':
          for (const path of (input.paths as string).split(',')) await tools().scm.stage(path);
          await tools().scm.commit('track');
          return null;
        default:
          throw new Error(`unknown op ${name}`);
      }
    },
    { fixtureUrl: sealedWorkbenchFixtureUrl, name, input },
  ) as Promise<T>;
}

async function settleReactions(page: Page): Promise<void> {
  // Two tail-serialized owner operations: the first joins publication of every
  // applied revision (queuing any refresh), the second runs after that refresh.
  await op(page, 'settle');
}

async function guestTree(page: Page): Promise<string[]> {
  const line = `node -e "const fs=require('fs');const out=[];const skip=new Set(['node_modules','.git','dist']);const w=(d,r)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=r+'/'+e.name;if(e.isDirectory()){if(skip.has(e.name))continue;out.push(p+'/');w(d+'/'+e.name,p);}else out.push(p);}};w('.','');console.log('@@T'+JSON.stringify(out.sort())+'T@@')"`;
  const result = await execLine(page, line);
  const match = /@@T(.*?)T@@/su.exec(result.out);
  if (match === null) throw new Error(`guest tree listing failed: ${result.out}`);
  return JSON.parse((match[1] as string).replace(/\s+/g, '')) as string[];
}

type Mode = 'files' | 'same' | 'then';

async function burst(page: Page, target: string, mode: Mode): Promise<Burst> {
  const before = await page.evaluate(() => {
    const tap = window.__ownerFrames;
    if (tap === undefined) throw new Error('owner frame tap missing');
    const digest = tap.lastStateDigest;
    tap.mark();
    return digest;
  });
  const scmBefore = await op<number>(page, 'scm-changes');
  const run = await execLine(page, `node rs.cjs ${target} ${N} ${mode}`);
  expect(run.exit, run.out).toBe(0);
  await settleReactions(page);
  const seen = await page.evaluate(() => {
    const tap = window.__ownerFrames as NonNullable<typeof window.__ownerFrames>;
    return { counts: { ...tap.counts }, last: tap.lastStateDigest };
  });
  const scm = await op<{ same: boolean; after: number }>(page, 'scm-final');
  const mirror = await op<string[]>(page, 'mirror');
  const tree = await guestTree(page);
  return {
    publications: seen.counts[STATE] ?? 0,
    scmRefreshes: seen.counts[HEALTH] ?? 0,
    scmSnapshots: seen.counts[SCM] ?? 0,
    frameChanged: seen.last !== before,
    scmFinalIsTruth: scm.same,
    filesFinalIsTruth: JSON.stringify(mirror) === JSON.stringify(tree),
    scmChanges: { before: scmBefore, after: scm.after },
  };
}

async function writeProject(page: Page, path: string, text: string): Promise<void> {
  await op(page, 'write', { path, text });
}

test('guest writes reach only the owner reactions that read them', async ({ page }) => {
  test.setTimeout(600_000);
  await page.addInitScript(installOwnerFrameTap);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-owner-reaction-scope',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  const where = await execLine(
    page,
    `node -e "console.log(process.cwd(), process.env.HOME, require('fs').existsSync('.gitignore'))"`,
  );
  console.log(`[reaction-scope] cwd HOME .gitignore: ${where.out.trim()}`);
  await writeProject(page, '/rs.cjs', SCRIPT);
  await writeProject(page, '/tracked.txt', 'v\n');
  await op(page, 'commit', { paths: '/rs.cjs,/tracked.txt' });

  const rows: Record<string, Burst> = {};
  const measure = async (name: string, target: string, mode: Mode = 'files') => {
    if (mode !== 'same')
      expect((await execLine(page, `node rs.cjs ${target} 0 setup`)).exit).toBe(0);
    await settleReactions(page);
    rows[name] = await burst(page, target, mode);
    console.log(`[reaction-scope] ${name} ${JSON.stringify(rows[name])}`);
  };

  await measure('tmp', '/tmp/rs');
  await measure('home-npm', '/home/rifty/.npm/rs');
  // Fault rows: a project write right behind an unpublished burst; a write
  // reaching the project through a guest link from /tmp.
  await measure('tmp-then-project', '/tmp/rs-then', 'then');
  const link = await execLine(
    page,
    `node -e "require('fs').mkdirSync('linked');require('fs').symlinkSync('/home/project/linked','/tmp/rs-link')"`,
  );
  expect(link.exit, link.out).toBe(0);
  await measure('tmp-link-into-project', '/tmp/rs-link');
  // The installer, not the guest, creates the tree: a guest mkdir of node_modules
  // itself revokes package-tree readiness (ADR-0307 'tree' impact).
  await writeProject(page, '/package.json', '{"name":"rs","version":"1.0.0"}\n');
  const install = await execLine(page, 'npm install');
  expect(install.exit, install.out).toBe(0);
  await writeProject(page, '/.gitignore', 'node_modules\n');
  await settleReactions(page);
  await measure('node_modules-gitignored', 'node_modules/rs-a');
  await measure('dist', 'dist/rs');
  await measure('.git', '.git/rs');
  await measure('.vite', '.vite/rs');
  await measure('tracked-file', 'tracked.txt', 'same');
  await measure('untracked-root', '.');
  await op(page, 'remove', { path: '/.gitignore' });
  await settleReactions(page);
  await measure('node_modules-no-gitignore', 'node_modules/rs-b');

  // Every row: the page and SCM end at the truth after the burst.
  for (const [name, row] of Object.entries(rows)) {
    expect.soft(row.scmFinalIsTruth, `${name}: SCM final answer`).toBe(true);
    expect.soft(row.filesFinalIsTruth, `${name}: Files mirror`).toBe(true);
  }
  // Rows whose writes cannot change the published frame / SCM's answer.
  for (const name of ['tmp', 'home-npm', 'node_modules-gitignored']) {
    expect.soft(rows[name]?.frameChanged, `${name}: frame`).toBe(false);
    expect.soft(rows[name]?.publications, `${name}: publications`).toBe(0);
    expect.soft(rows[name]?.scmRefreshes, `${name}: SCM refreshes`).toBe(0);
  }
  for (const name of ['tmp-then-project', 'tmp-link-into-project']) {
    expect.soft(rows[name]?.frameChanged, `${name}: frame`).toBe(true);
    expect.soft(rows[name]?.publications, `${name}: publications`).toBeGreaterThan(0);
    expect
      .soft(rows[name]?.scmChanges.after, `${name}: SCM sees it`)
      .toBeGreaterThan(rows[name]?.scmChanges.before ?? Number.POSITIVE_INFINITY);
  }
  for (const name of ['dist', '.git', 'node_modules-no-gitignore']) {
    expect.soft(rows[name]?.frameChanged, `${name}: frame`).toBe(false);
    expect.soft(rows[name]?.publications, `${name}: publications`).toBe(0);
  }
  await closeOwner(page);
});
