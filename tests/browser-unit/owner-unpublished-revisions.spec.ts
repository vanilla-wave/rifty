import { type Page, expect, test } from '@playwright/test';
import {
  bootOwner,
  closeOwner,
  execLine,
  gotoHarness,
  sealedWorkbenchFixtureUrl,
} from './fixtures.ts';
import { installOwnerFrameTap } from './owner-reaction-scope-tap.ts';

// ADR-0599: the owner holds tree revisions the page was never sent a frame for (guest
// writes outside what the Files frame reads). Every page holder of an owner revision —
// a save's ACK awaiting its reflection, a durability barrier, a read reply, Documents —
// must neither wait for a frame that never comes nor misreport. Real page, real owner.
const N = 100;
const STATE = 'workbench:project-vfs-state';
// A page operation that has not settled by then is reported as a hang, not awaited forever.
const HANG_MS = 60_000;

const SCRIPT = `const fs = require('fs');
const [dir, n, mark] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
for (let i = 0; i < +n; i++) {
  if (mark && i === n / 2) fs.writeFileSync(mark, '');
  fs.writeFileSync(dir + '/f' + i + '.txt', 'x' + i);
}
`;

type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** One named page operation on the sealed fixture, bounded by {@link HANG_MS}. */
async function pageOp(
  page: Page,
  name: string,
  input: Record<string, string> = {},
): Promise<Outcome> {
  return page.evaluate(
    async ({ fixtureUrl, name, input, hangMs }) => {
      const f = await import(/* @vite-ignore */ fixtureUrl);
      const files = () => f.currentProject().files;
      const versionOf = async (path: string): Promise<string> =>
        (await files().readFile(path)).version;
      const encode = (text: string) => new TextEncoder().encode(text);
      const globals = globalThis as unknown as { __doc?: { replace(t: string): void } };
      const run = async (): Promise<void> => {
        switch (name) {
          case 'open-document':
            globals.__doc = await f.currentProject().documents.open(input.path);
            return;
          case 'save-document': {
            const doc = globals.__doc as unknown as {
              replace(text: string): void;
              save(): Promise<void>;
              snapshot(): { dirty: boolean; staleReason: string | null; conflict: unknown };
            };
            doc.replace(input.text as string);
            await doc.save();
            const state = doc.snapshot();
            if (state.dirty || state.staleReason !== null || state.conflict !== null) {
              throw new Error(`document after save: ${JSON.stringify(state)}`);
            }
            return;
          }
          case 'create':
            await files().writeFile(input.path, encode('created'), { expectedVersion: null });
            return;
          case 'rename':
            await files().rename(input.path, input.target, {
              expectedSourceVersion: await versionOf(input.path as string),
              expectedTargetVersion: null,
            });
            return;
          case 'delete':
            await files().remove(input.path, {
              expectedVersion: await versionOf(input.path as string),
            });
            return;
          case 'barrier':
            await f.currentSessionTools().awaitDurability();
            await f.currentSessionTools().scm.refresh();
            return;
          default:
            throw new Error(`unknown op ${name}`);
        }
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const hang = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${name} did not settle (hang)`)), hangMs);
      });
      try {
        await Promise.race([run(), hang]);
        return { ok: true } as const;
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        clearTimeout(timer);
      }
    },
    { fixtureUrl: sealedWorkbenchFixtureUrl, name, input, hangMs: HANG_MS },
  ) as Promise<Outcome>;
}

/** The page's Files mirror, directories marked, sorted. */
async function mirror(page: Page): Promise<string[]> {
  return page.evaluate(async (fixtureUrl) => {
    const f = await import(/* @vite-ignore */ fixtureUrl);
    return (
      f.currentProject().files.snapshot().entries as readonly { path: string; kind: string }[]
    )
      .map((entry) => (entry.kind === 'dir' ? `${entry.path}/` : entry.path))
      .sort();
  }, sealedWorkbenchFixtureUrl);
}

/** The project tree as the guest reads it, minus the directories Files never lists. */
async function guestTree(page: Page): Promise<string[]> {
  const line = `node -e "const fs=require('fs');const out=[];const skip=new Set(['node_modules','.git','dist']);const w=(d,r)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=r+'/'+e.name;if(e.isDirectory()){if(skip.has(e.name))continue;out.push(p+'/');w(d+'/'+e.name,p);}else out.push(p);}};w('.','');console.log('@@T'+JSON.stringify(out.sort())+'T@@')"`;
  const result = await execLine(page, line);
  const match = /@@T(.*?)T@@/su.exec(result.out);
  if (match === null) throw new Error(`guest tree listing failed: ${result.out}`);
  return JSON.parse((match[1] as string).replace(/\s+/g, '')) as string[];
}

async function stateFrames(page: Page): Promise<number> {
  return page.evaluate((type) => window.__ownerFrames?.counts[type] ?? 0, STATE);
}

/** 100 guest writes into `/tmp` and 100 into the gitignored `node_modules`. */
async function unpublishedBurst(page: Page, tag: string): Promise<void> {
  const before = await stateFrames(page);
  for (const dir of [`/tmp/${tag}`, `node_modules/${tag}`]) {
    const run = await execLine(page, `node burst.cjs ${dir} ${N}`);
    expect(run.exit, run.out).toBe(0);
  }
  expect(await stateFrames(page), `${tag}: the burst sent the page no frame`).toBe(before);
}

async function expectOk(page: Page, name: string, input: Record<string, string> = {}) {
  expect(await pageOp(page, name, input), name).toEqual({ ok: true });
}

async function writeProject(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ fixtureUrl, path, text }) => {
      const f = await import(/* @vite-ignore */ fixtureUrl);
      await f.writeProjectText(path, text);
    },
    { fixtureUrl: sealedWorkbenchFixtureUrl, path, text },
  );
}

test('page operations settle and mirror the truth behind revisions the page was never sent', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await page.addInitScript(installOwnerFrameTap);
  await gotoHarness(page);
  const boot = {
    workspaceId: `bu-unpublished-revisions-${Date.now().toString(36)}`,
    template: 'hidden-empty' as const,
    persistence: 'required' as const,
  };
  await bootOwner(page, boot);
  await writeProject(page, '/scratch/burst.cjs', SCRIPT);
  await writeProject(page, '/scratch/doc.txt', 'v0\n');
  await writeProject(page, '/scratch/package.json', '{"name":"bu","version":"1.0.0"}\n');
  const install = await execLine(page, 'npm install');
  expect(install.exit, install.out).toBe(0);
  await writeProject(page, '/scratch/.gitignore', 'node_modules\n');

  await expectOk(page, 'open-document', { path: '/doc.txt' });
  await unpublishedBurst(page, 'save');
  await expectOk(page, 'save-document', { text: 'saved behind a burst\n' });
  await unpublishedBurst(page, 'create');
  await expectOk(page, 'create', { path: '/created.txt' });
  await unpublishedBurst(page, 'rename');
  await expectOk(page, 'rename', { path: '/created.txt', target: '/renamed.txt' });
  await unpublishedBurst(page, 'delete');
  await expectOk(page, 'delete', { path: '/renamed.txt' });
  await unpublishedBurst(page, 'barrier');
  await expectOk(page, 'barrier');
  expect(await mirror(page)).toEqual(await guestTree(page));

  // Reopen behind a burst: the new page's first snapshot is the truth; a save works.
  await unpublishedBurst(page, 'reopen');
  await closeOwner(page);
  await bootOwner(page, boot);
  expect(await mirror(page)).toEqual(await guestTree(page));
  await expectOk(page, 'open-document', { path: '/doc.txt' });
  await expectOk(page, 'save-document', { text: 'saved after reopen\n' });

  // Reload while a burst is mid-flight (its project marker reached the page, half its
  // `/tmp` writes still to come): the owner dies with the page.
  const midBurst = execLine(page, `node burst.cjs /tmp/mid ${20 * N} mid.mark`).catch(() => null);
  await expect.poll(() => mirror(page), { timeout: HANG_MS }).toContain('/mid.mark');
  await page.reload();
  await midBurst;
  await expect(page.locator('#browser-unit-harness')).toHaveAttribute('data-status', 'ready');
  await bootOwner(page, boot);
  expect(await mirror(page)).toEqual(await guestTree(page));
  await unpublishedBurst(page, 'after-reload');
  await expectOk(page, 'open-document', { path: '/doc.txt' });
  await expectOk(page, 'save-document', { text: 'saved after reload\n' });
  await expectOk(page, 'create', { path: '/after-reload.txt' });
  expect(await mirror(page)).toEqual(await guestTree(page));
  await closeOwner(page);
});
