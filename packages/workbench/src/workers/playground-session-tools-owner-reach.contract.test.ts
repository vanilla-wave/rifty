import { type GitIdentity, makeGit, vfsToGitFs } from '@riftydev/git';
import { RegistryClient } from '@riftydev/npm-client';
import { syncMirror } from '@riftydev/vfs';
import { LinkResolvingFsSync, MemoryFsSync, setSyncMirror } from '@riftydev/vfs/internal';
import { describe, expect, it, vi } from 'vitest';
import { SyncMirrorVfs } from '../glue/sync-mirror-vfs.ts';
import type {
  OwnerPlaygroundSessionToolsFrame,
  PlaygroundSessionToolResult,
} from '../workbench/internal/playground-session-tools-transport.ts';
import { createOwnerPackageState } from './owner-package-state.ts';
import { createOwnerVfsAuthorityComposition } from './owner-vfs-authority.ts';
import { createOwnerPlaygroundSessionTools } from './playground-session-tools-owner.ts';
import { createWorkbenchProjectVfs } from './workbench-project-vfs.ts';

// SCM reacts only to revisions that can change its answer: real owner, real
// Git over the owner mirror, real Files publication.
const ROOT = '/.rifty/workbench/v2/projects/project-a/tree';
const PRIVATE = '/.rifty/workbench/v2/projects/project-a/guest/tmp';
const PACKAGE_JSON = '{"name":"project-a","version":"1.0.0"}\n';
const IDENTITY: GitIdentity = Object.freeze({
  name: 'Reach Contract',
  email: 'reach@rifty.test',
  timestamp: 1_700_000_000,
  timezoneOffset: 0,
});
const encoder = new TextEncoder();
const BURST = 100;

type Session = Awaited<ReturnType<typeof session>>;

async function session(backing: MemoryFsSync = new MemoryFsSync()) {
  const vfs = new SyncMirrorVfs();
  const owner = createOwnerVfsAuthorityComposition(backing, {
    ownerEpoch: 'session-tools-reach-owner',
    initialRoots: ['/', '/.rifty'],
  });
  // As production: the owner's mirror follows links over the authority (ADR-0596).
  const links = new LinkResolvingFsSync(owner.authority);
  setSyncMirror(links, { async: vfs });
  const write = (path: string, text: string): void => {
    links.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    links.writeFileSync(path, encoder.encode(text));
  };
  write(`${ROOT}/package.json`, PACKAGE_JSON);
  write(`${ROOT}/src/main.ts`, 'export const value = 1;\n');
  write(`${ROOT}/.gitignore`, 'node_modules\ndist\nvendor\n');
  write(`${ROOT}/vendor/lib.js`, 'tracked despite the ignore\n');
  owner.authority.mkdirSync(PRIVATE, { recursive: true });
  const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: ROOT });
  await git.init();
  for (const path of ['package.json', 'src/main.ts', '.gitignore']) await git.add(path);
  await git.add('vendor/lib.js', { force: true });
  await git.commit({ message: 'initial', author: IDENTITY, committer: IDENTITY });

  const packages = createOwnerPackageState({
    initial: {
      cfg: {
        runtime: 'node-cli',
        root: ROOT,
        entryPath: `${ROOT}/src/main.ts`,
        packageName: 'project-a',
        packageVersion: '1.0.0',
        installDeps: {},
        packageJson: PACKAGE_JSON,
        seedFiles: {},
      },
      templateId: 'session-tools-reach',
      slug: 'project-a',
      fromScratch: true,
    },
    vfs,
    fsSync: owner.authority,
    installStampClaims: owner.installStampClaims,
    flush: () => owner.authority.flush(),
    nodeWorkerRuntimeEnv: {},
    log: () => {},
    registry: new RegistryClient({
      baseUrl: 'https://registry.invalid/',
      fetch: async () => new Response('', { status: 599 }),
    }),
    resolverUrl: () => undefined,
    resolverBundleBaseUrl: () => undefined,
    resolverPin: () => undefined,
  });
  const failures: Error[] = [];
  const projectVfs = createWorkbenchProjectVfs({
    projectRoot: ROOT,
    publicRoot: '/home/project',
    authority: owner.authority,
    appliedMutations: owner.appliedMutations,
    packageMutations: packages.mutations,
    durability: 'ephemeral',
    emit: () => {},
    fatal: (error) => failures.push(error),
  });
  projectVfs.publishSnapshot();
  const frames: OwnerPlaygroundSessionToolsFrame[] = [];
  const service = await createOwnerPlaygroundSessionTools({
    projectRoot: ROOT,
    publicRoot: '/home/project',
    owner,
    packages,
    projectVfs,
    vfs,
    git,
    commitIdentity: IDENTITY,
    tsWorkerUrl: 'ts-lsp-worker.js',
    nodeWorkerRuntimeEnv: {},
    spawnTsWorker: () => {
      throw new Error('TS worker stays lazy in the SCM reach contract');
    },
    send(frame) {
      frames.push(structuredClone(frame));
      return undefined;
    },
    fatal: (error) => failures.push(error),
    log: () => {},
  });

  let sequence = 0;
  const explicitRefresh = async (): Promise<PlaygroundSessionToolResult> => {
    const requestId = `reach-${String(++sequence)}`;
    await service.handle({
      type: 'workbench:playground-session-tools-request',
      requestId,
      operation: { type: 'scm:refresh' },
    });
    const response = frames.find(
      (frame) =>
        frame.type === 'workbench:playground-session-tools-response' &&
        frame.requestId === requestId,
    );
    if (response?.type !== 'workbench:playground-session-tools-response' || !response.response.ok) {
      throw new Error(`refresh ${requestId} failed`);
    }
    return response.response.result;
  };
  const refreshes = (): number =>
    frames.filter((frame) => frame.type === 'workbench:playground-session-tools-operational-health')
      .length;
  const lastAutomatic = () =>
    frames.findLast((frame) => frame.type === 'workbench:playground-session-tools-scm-snapshot');
  /** Each write a separate owner revision consumed apart, as a guest's fs RPCs land. */
  const burst = async (dir: string, tag: string): Promise<void> => {
    owner.authority.mkdirSync(dir, { recursive: true });
    for (let index = 0; index < BURST; index += 1) {
      owner.authority.writeFileSync(`${dir}/${tag}-${String(index)}.js`, encoder.encode(tag));
      await projectVfs.publicationBarrier();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  /** FIFO sentinel: a tracked edit's refresh lands after every refresh queued before it. */
  const sentinel = async (text: string): Promise<void> => {
    write(`${ROOT}/src/main.ts`, text);
    await vi.waitFor(() =>
      expect(lastAutomatic()).toMatchObject({
        snapshot: {
          changes: expect.arrayContaining([expect.objectContaining({ path: '/src/main.ts' })]),
        },
      }),
    );
  };
  const close = async (): Promise<void> => {
    await service.close();
    await packages.quiesce();
    await projectVfs.close();
    expect(failures).toEqual([]);
  };
  /** Let every queued automatic refresh run: barriers join publication, then the tail. */
  /** Tail-serialized ops: the first joins publication (queuing any refresh), the second runs
   * after that refresh — the browser lane's settle. */
  const quiesce = async (): Promise<void> => {
    for (let round = 0; round < 2; round += 1) {
      const requestId = `reach-${String(++sequence)}`;
      await service.handle({
        type: 'workbench:playground-session-tools-request',
        requestId,
        operation: { type: 'durability:flush' },
      });
    }
  };
  /** The automatic path's last answer equals an explicit refresh (the oracle). */
  const automaticIsTruth = async (): Promise<void> => {
    await quiesce();
    const automatic = lastAutomatic();
    const truth = await explicitRefresh();
    expect(
      automatic?.type === 'workbench:playground-session-tools-scm-snapshot'
        ? automatic.snapshot
        : service.initialScmSnapshot,
    ).toEqual(truth.type === 'scm:snapshot' ? truth.snapshot : truth);
  };
  return {
    owner,
    links,
    git,
    write,
    burst,
    sentinel,
    refreshes,
    lastAutomatic,
    explicitRefresh,
    quiesce,
    automaticIsTruth,
    projectVfs,
    frames,
    close,
  };
}

describe('owner-resident SCM reaction reach', () => {
  it.each([
    ['owner private area outside the repo', PRIVATE],
    ['gitignored node_modules', `${ROOT}/node_modules/pkg`],
    ['gitignored dist', `${ROOT}/dist/assets`],
  ])('refreshes SCM zero times for %s writes', async (_row, dir) => {
    const s = await session();
    const before = s.refreshes();

    await s.burst(dir, 'skip');
    await s.sentinel('export const value = 2;\n');

    expect(s.refreshes() - before).toBe(1); // the sentinel's own
    await s.close();
  });

  it.each([
    ['untracked project root files', `${ROOT}`],
    ['node_modules once .gitignore stops ignoring it', `${ROOT}/node_modules/pkg`],
    ['a force-added file under an ignored dir', `${ROOT}/vendor`],
  ])('reports the truth after a burst of %s', async (row, dir) => {
    const s = await session();
    if (row.startsWith('node_modules')) s.write(`${ROOT}/.gitignore`, 'dist\nvendor\n');
    if (dir.endsWith('/vendor')) s.write(`${ROOT}/vendor/lib.js`, 'edited\n');

    await s.burst(dir, 'seen');
    await s.sentinel('export const value = 3;\n');

    const automatic = s.lastAutomatic();
    const truth = await s.explicitRefresh();
    expect(truth).toMatchObject({ type: 'scm:snapshot' });
    expect(automatic).toMatchObject({
      snapshot: truth.type === 'scm:snapshot' ? truth.snapshot : null,
    });
    const paths = truth.type === 'scm:snapshot' ? truth.snapshot.changes.map((c) => c.path) : [];
    if (dir.endsWith('/vendor')) expect(paths).toContain('/vendor/lib.js');
    else expect(paths.filter((path) => path.includes('/seen-'))).toHaveLength(BURST);
    await s.close();
  });

  // Fault class: stale-derived-state. A skip memo learned from `.gitignore`
  // dies with the `.gitignore` edit: files written while ignored then show.
  it('reports files written while ignored once .gitignore un-ignores them', async () => {
    const s = await session();
    await s.burst(`${ROOT}/node_modules/pkg`, 'hidden');
    const before = s.refreshes();

    s.write(`${ROOT}/.gitignore`, 'dist\nvendor\n');
    await vi.waitFor(() => {
      const last = s.lastAutomatic();
      expect(
        last?.type === 'workbench:playground-session-tools-scm-snapshot'
          ? last.snapshot.changes.filter((change) => change.path.includes('/hidden-'))
          : [],
      ).toHaveLength(BURST);
    });
    expect(s.refreshes() - before).toBeGreaterThanOrEqual(1);
    await s.close();
  });
});

// SCM truth: after each sequence the automatic answer equals an explicit refresh.
// (A `.gitignore` that is a link: Git ≥ 2.32 never follows it, isomorphic-git does —
// backlog shell/git-gitignore-link-followed; no row here.)
describe('owner-resident SCM reaction reach: sequences across the memo', () => {
  const NM = `${ROOT}/node_modules/pkg`;
  it('.git/info/exclude ignores, then stops ignoring', async () => {
    const s = await session();
    s.write(`${ROOT}/.gitignore`, 'dist\n');
    s.write(`${ROOT}/.git/info/exclude`, 'node_modules\n');
    await s.burst(NM, 'a');
    await s.automaticIsTruth();
    s.write(`${ROOT}/.git/info/exclude`, '\n');
    await s.automaticIsTruth();
    s.write(`${NM}/after.js`, 'x');
    await s.automaticIsTruth();
    await s.close();
  });

  it('ignored burst, git add -f one file, then write to it; git rm --cached; commit', async () => {
    const s = await session();
    await s.burst(NM, 'a');
    await s.automaticIsTruth();
    await s.git.add('node_modules/pkg/a-1.js', { force: true });
    await s.automaticIsTruth();
    s.write(`${NM}/a-1.js`, 'changed');
    await s.automaticIsTruth();
    s.write(`${NM}/a-2.js`, 'changed');
    await s.automaticIsTruth();
    await s.git.commit({ message: 'force', author: IDENTITY, committer: IDENTITY });
    await s.automaticIsTruth();
    await s.git.remove('node_modules/pkg/a-1.js');
    await s.automaticIsTruth();
    s.write(`${NM}/a-1.js`, 'again');
    await s.automaticIsTruth();
    await s.close();
  });

  it('branch switch to a branch tracking a file in an ignored dir', async () => {
    const s = await session();
    await s.git.add('vendor/lib.js', { force: true });
    s.write(`${ROOT}/node_modules/pkg/kept.js`, 'kept');
    await s.git.add('node_modules/pkg/kept.js', { force: true });
    await s.git.commit({ message: 'kept', author: IDENTITY, committer: IDENTITY });
    await s.git.checkout({ op: 'switch', ref: 'side', create: true });
    await s.git.remove('node_modules/pkg/kept.js');
    await s.git.commit({ message: 'drop', author: IDENTITY, committer: IDENTITY });
    await s.burst(NM, 'b');
    await s.automaticIsTruth();
    await s.git.checkout({ op: 'switch', ref: 'main' });
    await s.automaticIsTruth();
    s.write(`${NM}/kept.js`, 'edited on main');
    await s.automaticIsTruth();
    await s.close();
  });

  it.each([
    ['negation', 'node_modules/*\n!node_modules/pkg/\n'],
    ['directory-only', 'node_modules/\n'],
    ['nested a/b only', 'a/b\n'],
    ['a ignored', 'a\n'],
  ])('%s pattern: bursts and un-ignore', async (_row, rules) => {
    const s = await session();
    s.write(`${ROOT}/.gitignore`, rules);
    await s.burst(NM, 'n');
    await s.burst(`${ROOT}/a/b`, 'ab');
    await s.automaticIsTruth();
    s.write(`${ROOT}/.gitignore`, 'dist\n');
    await s.automaticIsTruth();
    s.write(`${ROOT}/a/b/late.js`, 'late');
    await s.automaticIsTruth();
    await s.close();
  });

  it('nested .gitignore: created, edited, removed, renamed away, arriving in a moved dir', async () => {
    const s = await session();
    s.write(`${ROOT}/src/.gitignore`, 'gen\n');
    await s.burst(`${ROOT}/src/gen`, 'g');
    await s.automaticIsTruth();
    s.write(`${ROOT}/src/.gitignore`, 'other\n');
    await s.automaticIsTruth();
    s.write(`${ROOT}/src/.gitignore`, 'gen\n');
    await s.burst(`${ROOT}/src/gen`, 'h');
    s.links.renameSync(`${ROOT}/src/.gitignore`, `${ROOT}/src/gitignore.bak`);
    await s.automaticIsTruth();
    s.write(`${PRIVATE}/moved/.gitignore`, '*.log\n');
    s.write(`${PRIVATE}/moved/x.log`, 'log');
    s.links.renameSync(`${PRIVATE}/moved`, `${ROOT}/moved`);
    await s.automaticIsTruth();
    s.write(`${ROOT}/moved/y.log`, 'log');
    await s.automaticIsTruth();
    s.links.rmSync(`${ROOT}/moved/.gitignore`, {});
    await s.automaticIsTruth();
    await s.close();
  });

  // Fault class: lost-update. Git follows a `.git` link or `gitdir:` file (git 2.43 does):
  // a write to the git dir lands outside the repo yet changes status.
  it.each([
    ['a link', (s: Session) => s.links.symlinkSync(`${PRIVATE}/gitdir`, `${ROOT}/.git`)],
    ['a gitdir: file', (s: Session) => s.write(`${ROOT}/.git`, `gitdir: ${PRIVATE}/gitdir\n`)],
  ])('.git is %s to a git dir outside the repo', async (_row, point) => {
    const s = await session();
    const head = await s.git.resolveRef('HEAD');
    s.links.renameSync(`${ROOT}/.git`, `${PRIVATE}/gitdir`);
    point(s);
    s.write(`${ROOT}/scratch.txt`, 'untracked');
    await s.automaticIsTruth();
    s.write(`${PRIVATE}/gitdir/info/exclude`, 'scratch.txt\n');
    await s.automaticIsTruth();
    // statusMatrix may ignore external info/exclude. Both layouts read the external HEAD.
    s.write(`${PRIVATE}/gitdir/refs/heads/switched`, `${head}\n`);
    s.write(`${PRIVATE}/gitdir/HEAD`, 'ref: refs/heads/switched\n');
    await s.quiesce();
    expect(s.lastAutomatic()).toMatchObject({ snapshot: { branch: 'switched' } });
    await s.automaticIsTruth();
    await s.close();
  });
});

describe('owner-resident SCM reaction reach: a link inside the git dir', () => {
  // Fault class: lost-update. `.git/info` a link out of the repo: its exclude is read through it.
  it.each(['info', 'info/exclude'])('.git/%s is a link outside the repo', async (linked) => {
    const s = await session();
    s.write(`${PRIVATE}/info/exclude`, '\n');
    const link = `${ROOT}/.git/${linked}`;
    s.links.mkdirSync(`${ROOT}/.git/info`, { recursive: true });
    s.links.rmSync(link, { recursive: true, force: true });
    s.links.symlinkSync(`${PRIVATE}/${linked}`, link);
    s.write(`${ROOT}/scratch.txt`, 'untracked');
    await s.automaticIsTruth();
    expect(s.lastAutomatic()).toMatchObject({ snapshot: { changes: [{ path: '/scratch.txt' }] } });
    s.write(`${PRIVATE}/info/exclude`, 'scratch.txt\n');
    await s.automaticIsTruth();
    expect(s.lastAutomatic()).toMatchObject({ snapshot: { changes: [] } });
    s.links.rmSync(link, {});
    s.links.mkdirSync(`${ROOT}/.git/info`, { recursive: true });
    await s.burst(PRIVATE, 'after-unlink');
    await s.automaticIsTruth();
    await s.close();
  });
});

describe('owner-resident SCM reaction reach: concurrency', () => {
  // Fault class: stale-derived-state. Only a successful read restores permission to skip.
  it.each([PRIVATE, `${ROOT}/node_modules`])(
    'retries a failed refresh on the next write in %s, then skips again',
    async (dir) => {
      const backing = new IndexReadFault();
      const s = await session(backing);
      const health = () =>
        s.frames.findLast(
          (frame) => frame.type === 'workbench:playground-session-tools-operational-health',
        );
      backing.failing = true;
      s.write(`${ROOT}/src/main.ts`, 'edited during index failure');
      await s.quiesce();
      expect(health()).toMatchObject({ health: { status: 'degraded' } });
      s.projectVfs.publishSnapshot(); // same revision, no retry
      await s.quiesce();
      expect(s.refreshes()).toBe(1);

      backing.failing = false;
      s.write(`${dir}/next.js`, 'x');
      await s.quiesce();
      expect(health()).toMatchObject({ health: { status: 'healthy' } });
      expect(s.lastAutomatic()).toMatchObject({
        snapshot: { changes: [{ path: '/src/main.ts', code: ' M' }] },
      });
      s.write(`${dir}/later.js`, 'y');
      await s.quiesce();
      expect(s.refreshes()).toBe(2);
      await s.close();
    },
  );

  // Fault class: lost-update × reorder. Revisions consumed while a refresh holds the consistent
  // read (dirty taken) still reach SCM: skip-class and tracked writes interleaved with refreshes.
  it('revisions landing while refreshes run end at the truth', async () => {
    const s = await session();
    const pending: Promise<unknown>[] = [];
    for (let round = 0; round < 20; round += 1) {
      pending.push(s.explicitRefresh());
      s.write(`${ROOT}/node_modules/pkg/r-${String(round)}.js`, 'x');
      s.write(`${PRIVATE}/r-${String(round)}.js`, 'x');
      if (round % 3 === 0) s.write(`${ROOT}/src/r-${String(round)}.ts`, 'x');
      await s.projectVfs.publicationBarrier();
    }
    await Promise.all(pending);
    await s.automaticIsTruth();
    await s.close();
  });

  // Fault class: torn-state. Close with skip-class and refreshing revisions queued: the
  // refresh already admitted finishes, close settles, no failure (`close` checks).
  it('close with an automatic refresh queued settles without failure', async () => {
    const s = await session();
    s.write(`${ROOT}/src/queued.ts`, 'x');
    s.write(`${ROOT}/node_modules/pkg/queued.js`, 'x');
    await s.projectVfs.publicationBarrier();
    s.write(`${ROOT}/src/queued-2.ts`, 'x');
    await s.close();
  });

  // Fault class: provenance-lie. A failed prune read proves nothing: the refresh runs and its
  // failure reaches the page as degraded SCM health, never a silent skip.
  it('a skip probe that cannot read the index refreshes and reports degraded health', async () => {
    const backing = new IndexReadFault();
    const s = await session(backing);
    backing.failing = true;
    s.write(`${ROOT}/node_modules/pkg/probe.js`, 'x');
    await s.quiesce();
    expect(s.frames).toContainEqual(
      expect.objectContaining({
        type: 'workbench:playground-session-tools-operational-health',
        health: expect.objectContaining({
          status: 'degraded',
          error: expect.objectContaining({ message: INDEX_FAULT }),
        }),
      }),
    );
    backing.failing = false;
    await s.close();
  });
});

describe('owner-resident SCM reaction reach: an ignored .gitignore', () => {
  // Git reads a directory's `.gitignore` even when that file is itself ignored.
  it('an edit to an ignored nested .gitignore reaches the automatic answer', async () => {
    const s = await session();
    s.write(`${ROOT}/.gitignore`, 'src/.gitignore\n');
    s.write(`${ROOT}/src/.gitignore`, '*.log\n');
    s.write(`${ROOT}/src/a.log`, 'hidden');
    await s.quiesce();
    await s.explicitRefresh();
    s.write(`${ROOT}/src/.gitignore`, '!*.log\n');
    await s.automaticIsTruth();
    await s.close();
  });
});

const INDEX_FAULT = 'backing store: index unreadable';

/** The backing store (an OS boundary) fails reads of the git index while `failing`. */
class IndexReadFault extends MemoryFsSync {
  failing = false;
  override readFileBytesSync(path: string): Uint8Array {
    if (this.failing && path.endsWith('/.git/index')) throw new Error(INDEX_FAULT);
    return super.readFileBytesSync(path);
  }
}
