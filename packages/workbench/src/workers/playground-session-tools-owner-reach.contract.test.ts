import { type GitIdentity, makeGit, vfsToGitFs } from '@riftydev/git';
import { RegistryClient } from '@riftydev/npm-client';
import { syncMirror } from '@riftydev/vfs';
import { MemoryFsSync, setSyncMirror } from '@riftydev/vfs/internal';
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

async function session() {
  const vfs = new SyncMirrorVfs();
  const owner = createOwnerVfsAuthorityComposition(new MemoryFsSync(), {
    ownerEpoch: 'session-tools-reach-owner',
    initialRoots: ['/', '/.rifty'],
  });
  setSyncMirror(owner.authority, { async: vfs });
  const write = (path: string, text: string): void => {
    owner.authority.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    owner.authority.writeFileSync(path, encoder.encode(text));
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
  return { owner, write, burst, sentinel, refreshes, lastAutomatic, explicitRefresh, close };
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

    const truth = await s.explicitRefresh();
    expect(truth).toMatchObject({ type: 'scm:snapshot' });
    expect(
      s.lastAutomatic()?.type === 'workbench:playground-session-tools-scm-snapshot' &&
        s.lastAutomatic(),
    ).toMatchObject({ snapshot: truth.type === 'scm:snapshot' ? truth.snapshot : null });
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
