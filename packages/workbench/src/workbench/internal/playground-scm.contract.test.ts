import {
  EMPTY_COMMIT_MESSAGE_ERROR,
  type GitIdentity,
  type GitPorcelainXY,
  type LogEntry,
  makeGit,
  requireSupportedStatusEntries,
  vfsToGitFs,
} from '@riftydev/git';
import type { MemoryVfs, Vfs } from '@riftydev/vfs';
import { createMemoryFs } from '@riftydev/vfs/internal';
import { describe, expect, it, vi } from 'vitest';
import { createPlaygroundScmAdapter as createAdapter } from './playground-scm.ts';

const PROJECT_ROOT = '/.rifty/workbench/v2/projects/project-a/tree';
const FOREIGN_OWNER_FILE = '/.rifty/workbench/v2/projects/project-b/tree/src/foreign.bin';
const MIXED = '/src/mixed.bin';
const DISCARD = '/src/discard.bin';
const UNTRACKED = '/src/untracked.bin';
const INITIAL_MIXED = Uint8Array.from([0, 255, 1]);
const STAGED_MIXED = Uint8Array.from([2, 0, 254]);
const WORKING_MIXED = Uint8Array.from([4, 253, 0]);
const INITIAL_DISCARD = Uint8Array.from([6, 0, 7]);
const WORKING_DISCARD = Uint8Array.from([8, 0, 9]);
const UNTRACKED_BYTES = Uint8Array.from([10, 0, 11]);
const ADD_STAGED = '/matrix/add-staged.bin';
const ADD_WORKING = '/matrix/add-working.bin';
const MODIFY_STAGED = '/matrix/modify-staged.bin';
const MODIFY_WORKING = '/matrix/modify-working.bin';
const DELETE_STAGED = '/matrix/delete-staged.bin';
const DELETE_WORKING = '/matrix/delete-working.bin';
const MATRIX_BYTES = Object.freeze({
  addStaged: Uint8Array.from([21, 0, 22]),
  addWorking: Uint8Array.from([23, 0, 24]),
  modifyStagedHead: Uint8Array.from([31, 0, 32]),
  modifyStagedIndex: Uint8Array.from([33, 0, 34]),
  modifyWorkingHead: Uint8Array.from([41, 0, 42]),
  modifyWorkingTree: Uint8Array.from([43, 0, 44]),
  deleteStagedHead: Uint8Array.from([51, 0, 52]),
  deleteWorkingHead: Uint8Array.from([61, 0, 62]),
});
const COMMIT_IDENTITY: GitIdentity = Object.freeze({
  name: 'Playground SCM Contract',
  email: 'scm-contract@rifty.test',
  timestamp: 1_700_000_000,
  timezoneOffset: 0,
});
const PUBLIC_METHODS = Object.freeze([
  'commit',
  'diff',
  'discard',
  'refresh',
  'snapshot',
  'stage',
  'subscribe',
  'unstage',
]);

interface PlaygroundScmSupportedChange {
  readonly path: string;
  readonly code: GitPorcelainXY;
  readonly area: 'staged' | 'working';
}

interface PlaygroundScmStatusGap {
  readonly path: string;
  readonly rawStatusMatrixCode: string;
}

type PlaygroundScmChange = PlaygroundScmSupportedChange | PlaygroundScmStatusGap;

interface PlaygroundScmSnapshot {
  readonly branch?: string;
  readonly history: readonly LogEntry[];
  readonly changes: readonly PlaygroundScmChange[];
}

interface PlaygroundScmBlob {
  readonly source: 'head' | 'index' | 'working' | 'empty';
  readonly bytes: Uint8Array;
}

interface PlaygroundScmDiff {
  readonly original: PlaygroundScmBlob;
  readonly modified: PlaygroundScmBlob;
}

interface PlaygroundScm {
  snapshot(): PlaygroundScmSnapshot;
  subscribe(listener: (snapshot: PlaygroundScmSnapshot) => void): () => void;
  refresh(): Promise<PlaygroundScmSnapshot>;
  diff(change: PlaygroundScmChange): Promise<PlaygroundScmDiff>;
  stage(path: string): Promise<void>;
  unstage(path: string): Promise<void>;
  discard(path: string): Promise<void>;
  commit(message: string): Promise<string>;
}

interface PlaygroundScmAuthority {
  readonly projectRoot: string;
  readonly vfs: Vfs;
  readonly git: ReturnType<typeof makeGit>;
  readonly commitIdentity: GitIdentity;
}

type CreatePlaygroundScmAdapter = (authority: PlaygroundScmAuthority) => Promise<PlaygroundScm>;

const createPlaygroundScmAdapter: CreatePlaygroundScmAdapter = createAdapter;

interface ScmHarness {
  readonly vfs: MemoryVfs;
  readonly git: ReturnType<typeof makeGit>;
  readonly scm: PlaygroundScm;
}

interface DiffMatrixCase {
  readonly name: string;
  readonly path: string;
  readonly code: string;
  readonly area: PlaygroundScmSupportedChange['area'];
  readonly original: { readonly source: PlaygroundScmBlob['source']; readonly bytes: Uint8Array };
  readonly modified: { readonly source: PlaygroundScmBlob['source']; readonly bytes: Uint8Array };
}

type TreeSnapshot = readonly (readonly [path: string, bytes: readonly number[]])[];

function ownerPath(publicPath: string): string {
  return `${PROJECT_ROOT}${publicPath}`;
}

async function write(vfs: Vfs, publicPath: string, bytes: Uint8Array): Promise<void> {
  const path = ownerPath(publicPath);
  await vfs.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  await vfs.writeFile(path, new Uint8Array(bytes));
}

async function treeSnapshot(vfs: Vfs): Promise<TreeSnapshot> {
  const files: Array<readonly [string, readonly number[]]> = [];
  const walk = async (directory: string): Promise<void> => {
    const entries = [...(await vfs.readdir(directory))].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
    for (const entry of entries) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory) await walk(path);
      else files.push([path, [...(await vfs.readFile(path))]]);
    }
  };
  await walk(PROJECT_ROOT);
  return files;
}

async function statusSnapshot(
  git: ReturnType<typeof makeGit>,
): Promise<readonly { readonly filepath: string; readonly status: string }[]> {
  return [...requireSupportedStatusEntries(await git.status())]
    .map(({ filepath, status }) => ({ filepath, status }))
    .sort((left, right) => left.filepath.localeCompare(right.filepath));
}

function expectedChange(
  path: string,
  code: GitPorcelainXY,
  area: PlaygroundScmSupportedChange['area'],
): PlaygroundScmSupportedChange {
  return { path, code, area };
}

const INITIAL_CHANGES = Object.freeze([
  expectedChange(MIXED, 'MM', 'staged'),
  expectedChange(DISCARD, ' M', 'working'),
  expectedChange(MIXED, 'MM', 'working'),
  expectedChange(UNTRACKED, '??', 'working'),
]);

async function harness(): Promise<ScmHarness> {
  const { vfs, fsSync } = createMemoryFs();
  await vfs.mkdir(PROJECT_ROOT, { recursive: true });
  const git = makeGit({ fs: vfsToGitFs(fsSync), dir: PROJECT_ROOT });
  await git.init();
  await write(vfs, MIXED, INITIAL_MIXED);
  await write(vfs, DISCARD, INITIAL_DISCARD);
  await git.add(MIXED.slice(1));
  await git.add(DISCARD.slice(1));
  await git.commit({
    message: 'initial byte fixtures',
    author: COMMIT_IDENTITY,
    committer: COMMIT_IDENTITY,
  });

  await write(vfs, MIXED, STAGED_MIXED);
  await git.add(MIXED.slice(1));
  await write(vfs, MIXED, WORKING_MIXED);
  await write(vfs, DISCARD, WORKING_DISCARD);
  await write(vfs, UNTRACKED, UNTRACKED_BYTES);

  const scm = await createPlaygroundScmAdapter({
    projectRoot: PROJECT_ROOT,
    vfs,
    git,
    commitIdentity: COMMIT_IDENTITY,
  });
  return { vfs, git, scm };
}

async function commitRefusalHarness(
  state: 'clean' | 'staged' | 'unstaged' | 'untracked',
): Promise<ScmHarness> {
  const { vfs, fsSync } = createMemoryFs();
  await vfs.mkdir(PROJECT_ROOT, { recursive: true });
  const git = makeGit({ fs: vfsToGitFs(fsSync), dir: PROJECT_ROOT });
  await git.init();
  await write(vfs, '/tracked.txt', Uint8Array.from([1]));
  await git.add('tracked.txt');
  await git.commit({
    message: 'seed commit refusal states',
    author: COMMIT_IDENTITY,
    committer: COMMIT_IDENTITY,
  });
  if (state === 'staged' || state === 'unstaged') {
    await write(vfs, '/tracked.txt', Uint8Array.from([2]));
  }
  if (state === 'staged') await git.add('tracked.txt');
  if (state === 'untracked') await write(vfs, '/untracked.txt', Uint8Array.from([3]));
  const scm = await createPlaygroundScmAdapter({
    projectRoot: PROJECT_ROOT,
    vfs,
    git,
    commitIdentity: COMMIT_IDENTITY,
  });
  return { vfs, git, scm };
}

function withStatusEntries(
  git: ReturnType<typeof makeGit>,
  entries: readonly unknown[] | (() => readonly unknown[]),
): ReturnType<typeof makeGit> {
  return new Proxy(git, {
    get(target, property, receiver) {
      if (property === 'status') {
        return async () => (typeof entries === 'function' ? entries() : entries);
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

async function diffMatrixHarness(): Promise<ScmHarness> {
  const { vfs, fsSync } = createMemoryFs();
  await vfs.mkdir(PROJECT_ROOT, { recursive: true });
  const git = makeGit({ fs: vfsToGitFs(fsSync), dir: PROJECT_ROOT });
  await git.init();
  await write(vfs, MODIFY_STAGED, MATRIX_BYTES.modifyStagedHead);
  await write(vfs, MODIFY_WORKING, MATRIX_BYTES.modifyWorkingHead);
  await write(vfs, DELETE_STAGED, MATRIX_BYTES.deleteStagedHead);
  await write(vfs, DELETE_WORKING, MATRIX_BYTES.deleteWorkingHead);
  for (const path of [MODIFY_STAGED, MODIFY_WORKING, DELETE_STAGED, DELETE_WORKING]) {
    await git.add(path.slice(1));
  }
  await git.commit({
    message: 'seed complete SCM diff matrix',
    author: COMMIT_IDENTITY,
    committer: COMMIT_IDENTITY,
  });

  await write(vfs, ADD_STAGED, MATRIX_BYTES.addStaged);
  await git.add(ADD_STAGED.slice(1));
  await write(vfs, ADD_WORKING, MATRIX_BYTES.addWorking);
  await write(vfs, MODIFY_STAGED, MATRIX_BYTES.modifyStagedIndex);
  await git.add(MODIFY_STAGED.slice(1));
  await write(vfs, MODIFY_WORKING, MATRIX_BYTES.modifyWorkingTree);
  await vfs.rm(ownerPath(DELETE_STAGED));
  await git.remove(DELETE_STAGED.slice(1));
  await vfs.rm(ownerPath(DELETE_WORKING));

  const scm = await createPlaygroundScmAdapter({
    projectRoot: PROJECT_ROOT,
    vfs,
    git,
    commitIdentity: COMMIT_IDENTITY,
  });
  return { vfs, git, scm };
}

const DIFF_MATRIX: readonly DiffMatrixCase[] = Object.freeze([
  {
    name: 'add staged',
    path: ADD_STAGED,
    code: 'A ',
    area: 'staged',
    original: { source: 'empty', bytes: new Uint8Array() },
    modified: { source: 'index', bytes: MATRIX_BYTES.addStaged },
  },
  {
    name: 'add working',
    path: ADD_WORKING,
    code: '??',
    area: 'working',
    original: { source: 'empty', bytes: new Uint8Array() },
    modified: { source: 'working', bytes: MATRIX_BYTES.addWorking },
  },
  {
    name: 'modify staged',
    path: MODIFY_STAGED,
    code: 'M ',
    area: 'staged',
    original: { source: 'head', bytes: MATRIX_BYTES.modifyStagedHead },
    modified: { source: 'index', bytes: MATRIX_BYTES.modifyStagedIndex },
  },
  {
    name: 'modify working',
    path: MODIFY_WORKING,
    code: ' M',
    area: 'working',
    original: { source: 'head', bytes: MATRIX_BYTES.modifyWorkingHead },
    modified: { source: 'working', bytes: MATRIX_BYTES.modifyWorkingTree },
  },
  {
    name: 'delete staged',
    path: DELETE_STAGED,
    code: 'D ',
    area: 'staged',
    original: { source: 'head', bytes: MATRIX_BYTES.deleteStagedHead },
    modified: { source: 'empty', bytes: new Uint8Array() },
  },
  {
    name: 'delete working',
    path: DELETE_WORKING,
    code: ' D',
    area: 'working',
    original: { source: 'head', bytes: MATRIX_BYTES.deleteWorkingHead },
    modified: { source: 'empty', bytes: new Uint8Array() },
  },
]);

function findChange(
  snapshot: PlaygroundScmSnapshot,
  path: string,
  area: PlaygroundScmSupportedChange['area'],
): PlaygroundScmSupportedChange {
  const change = snapshot.changes.find(
    (candidate): candidate is PlaygroundScmSupportedChange =>
      'area' in candidate && candidate.path === path && candidate.area === area,
  );
  if (change === undefined) throw new Error(`Missing ${area} change ${path}`);
  return change;
}

function expectFrozenSnapshot(snapshot: PlaygroundScmSnapshot): void {
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot.history)).toBe(true);
  expect(Object.isFrozen(snapshot.changes)).toBe(true);
  for (const change of snapshot.changes) expect(Object.isFrozen(change)).toBe(true);
  for (const entry of snapshot.history) {
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.isFrozen(entry.author)).toBe(true);
    expect(Object.isFrozen(entry.committer)).toBe(true);
    expect(Object.isFrozen(entry.parents)).toBe(true);
  }
}

async function expectExactSnapshot(
  h: ScmHarness,
  changes: readonly PlaygroundScmChange[],
): Promise<PlaygroundScmSnapshot> {
  const snapshot = h.scm.snapshot();
  expect(snapshot).toEqual({
    branch: 'main',
    history: await h.git.log(),
    changes,
  });
  expectFrozenSnapshot(snapshot);
  return snapshot;
}

function expectDiff(
  diff: PlaygroundScmDiff,
  expected: {
    readonly original: { readonly source: PlaygroundScmBlob['source']; readonly bytes: Uint8Array };
    readonly modified: { readonly source: PlaygroundScmBlob['source']; readonly bytes: Uint8Array };
  },
): void {
  expect(diff).toEqual(expected);
  expect(Object.isFrozen(diff)).toBe(true);
  expect(Object.isFrozen(diff.original)).toBe(true);
  expect(Object.isFrozen(diff.modified)).toBe(true);
}

describe('Playground SCM real-backend Contract+RED', () => {
  // Fault class: false-fallback. A path-local classifier gap must be visible
  // without dropping supported siblings or rejecting owner SCM construction.
  it('keeps supported paths available while one status matrix path is unsupported', async () => {
    const h = await harness();
    const git = withStatusEntries(h.git, [
      { kind: 'supported', filepath: 'src/edited.ts', status: '121' },
      { kind: 'unsupported', filepath: 'src/future.ts', rawStatusMatrixCode: '999' },
      { kind: 'supported', filepath: 'src/new.ts', status: '020' },
    ]);

    const scm = await createPlaygroundScmAdapter({
      projectRoot: PROJECT_ROOT,
      vfs: h.vfs,
      git,
      commitIdentity: COMMIT_IDENTITY,
    });

    expect(scm.snapshot().changes).toEqual([
      { path: '/src/edited.ts', code: ' M', area: 'working' },
      { path: '/src/future.ts', rawStatusMatrixCode: '999' },
      { path: '/src/new.ts', code: '??', area: 'working' },
    ]);
    await expect(scm.refresh()).resolves.toEqual(scm.snapshot());

    const gap = scm
      .snapshot()
      .changes.find((change) => change.path === '/src/future.ts') as PlaygroundScmChange;
    await expect(scm.diff(gap)).rejects.toThrow(/git\.status-matrix\.999/);
    await expect(scm.stage('/src/future.ts')).rejects.toThrow(/git\.status-matrix\.999/);

    await write(h.vfs, '/src/new.ts', Uint8Array.from([1, 2, 3]));
    await expect(scm.stage('/src/new.ts')).resolves.toBeUndefined();
  });

  it('rechecks status before unstage so a post-snapshot gap cannot be mutated', async () => {
    const h = await harness();
    let entries: readonly unknown[] = [
      { kind: 'supported', filepath: 'src/future.ts', status: '122' },
    ];
    const unstage = vi.spyOn(h.git, 'unstage').mockResolvedValue();
    const scm = await createPlaygroundScmAdapter({
      projectRoot: PROJECT_ROOT,
      vfs: h.vfs,
      git: withStatusEntries(h.git, () => entries),
      commitIdentity: COMMIT_IDENTITY,
    });

    entries = [{ kind: 'unsupported', filepath: 'src/future.ts', rawStatusMatrixCode: '999' }];
    await expect(scm.unstage('/src/future.ts')).rejects.toThrow(/git\.status-matrix\.999/);
    expect(unstage).not.toHaveBeenCalled();
  });

  it('rechecks every status path before commit so a post-snapshot gap cannot be committed', async () => {
    const h = await harness();
    let entries: readonly unknown[] = await h.git.status();
    const commit = vi.spyOn(h.git, 'commit');
    const scm = await createPlaygroundScmAdapter({
      projectRoot: PROJECT_ROOT,
      vfs: h.vfs,
      git: withStatusEntries(h.git, () => entries),
      commitIdentity: COMMIT_IDENTITY,
    });

    entries = [
      ...entries,
      { kind: 'unsupported', filepath: 'src/future.ts', rawStatusMatrixCode: '999' },
    ];
    await expect(scm.commit('must not commit a status gap')).rejects.toThrow(
      /git\.status-matrix\.999/,
    );
    expect(commit).not.toHaveBeenCalled();
  });

  it('refuses an empty commit message before consulting staged state', async () => {
    const h = await commitRefusalHarness('staged');
    const headBefore = await h.git.resolveRef('HEAD');

    await expect(h.scm.commit('')).rejects.toThrow(EMPTY_COMMIT_MESSAGE_ERROR);

    expect(await h.git.resolveRef('HEAD')).toBe(headBefore);
  });

  it.each([
    ['clean', 'nothing to commit, working tree clean'],
    ['unstaged', 'no changes added to commit'],
    ['untracked', 'nothing added to commit but untracked files present'],
  ] as const)('shares the shell commit refusal for a %s tree', async (state, refusal) => {
    const h = await commitRefusalHarness(state);
    const headBefore = await h.git.resolveRef('HEAD');

    await expect(h.scm.commit(`${state} refusal`)).rejects.toThrow(refusal);

    expect(await h.git.resolveRef('HEAD')).toBe(headBefore);
  });

  it.each([
    ['110', INITIAL_DISCARD],
    ['120', WORKING_DISCARD],
  ] as const)(
    'projects matrix %s as staged deletion plus same-path untracked worktree bytes',
    async (matrixCode, recreated) => {
      const { vfs, fsSync } = createMemoryFs();
      await vfs.mkdir(PROJECT_ROOT, { recursive: true });
      const git = makeGit({ fs: vfsToGitFs(fsSync), dir: PROJECT_ROOT });
      await git.init();
      await write(vfs, DISCARD, INITIAL_DISCARD);
      await git.add(DISCARD.slice(1));
      await git.commit({
        message: 'seed staged-delete recreation',
        author: COMMIT_IDENTITY,
        committer: COMMIT_IDENTITY,
      });
      await git.remove(DISCARD.slice(1));
      await write(vfs, DISCARD, recreated);
      expect(
        requireSupportedStatusEntries(await git.status()).find(
          ({ filepath }) => filepath === DISCARD.slice(1),
        )?.status,
      ).toBe(matrixCode);

      const scm = await createPlaygroundScmAdapter({
        projectRoot: PROJECT_ROOT,
        vfs,
        git,
        commitIdentity: COMMIT_IDENTITY,
      });
      const staged = findChange(scm.snapshot(), DISCARD, 'staged');
      const working = findChange(scm.snapshot(), DISCARD, 'working');
      expect(staged.code).toBe('D ');
      expect(working.code).toBe('??');
      expectDiff(await scm.diff(staged), {
        original: { source: 'head', bytes: INITIAL_DISCARD },
        modified: { source: 'empty', bytes: new Uint8Array() },
      });
      expectDiff(await scm.diff(working), {
        original: { source: 'empty', bytes: new Uint8Array() },
        modified: { source: 'working', bytes: recreated },
      });
    },
  );

  it('filters the reserved root .rifty metadata namespace before public path validation', async () => {
    const { vfs, fsSync } = createMemoryFs();
    await vfs.mkdir(PROJECT_ROOT, { recursive: true });
    const git = makeGit({ fs: vfsToGitFs(fsSync), dir: PROJECT_ROOT });
    await git.init();
    await write(vfs, '/package.json', Uint8Array.from([123, 125, 10]));
    await git.add('package.json');
    await git.commit({
      message: 'seed public source',
      author: COMMIT_IDENTITY,
      committer: COMMIT_IDENTITY,
    });
    await write(vfs, '/.rifty/vite-config.seeded', Uint8Array.from([49]));

    const scm = await createPlaygroundScmAdapter({
      projectRoot: PROJECT_ROOT,
      vfs,
      git,
      commitIdentity: COMMIT_IDENTITY,
    });

    expect(scm.snapshot().changes).toEqual([]);
    await expect(scm.refresh()).resolves.toMatchObject({ changes: [] });
  });

  it('publishes one exact frozen project-rooted snapshot and replays the latest value', async () => {
    const h = await harness();
    const initial = await expectExactSnapshot(h, INITIAL_CHANGES);
    const publications: PlaygroundScmSnapshot[] = [];
    const unsubscribe = h.scm.subscribe((snapshot) => publications.push(snapshot));

    expect(Object.keys(h.scm).sort()).toEqual(PUBLIC_METHODS);
    expect(Object.isFrozen(h.scm)).toBe(true);
    expect('close' in h.scm).toBe(false);
    expect('dispose' in h.scm).toBe(false);
    expect(publications).toEqual([initial]);
    expect(publications[0]).toBe(initial);
    expect(JSON.stringify(initial)).not.toContain(PROJECT_ROOT);
    expect(JSON.stringify(initial)).not.toContain('.git');

    const refreshed = await h.scm.refresh();
    expect(refreshed).toEqual(initial);
    expect(h.scm.snapshot()).toBe(refreshed);
    expect(publications.at(-1)).toBe(refreshed);
    expectFrozenSnapshot(refreshed);

    expect(() => {
      (refreshed.changes as PlaygroundScmChange[]).push(
        expectedChange('/caller-mutation', '??', 'working'),
      );
    }).toThrow(TypeError);
    const firstHistory = refreshed.history[0];
    if (firstHistory === undefined) throw new Error('Expected seeded Git history');
    expect(() => {
      firstHistory.author.name = 'caller mutation';
    }).toThrow(TypeError);
    expect(() => {
      firstHistory.parents.push('caller-mutation');
    }).toThrow(TypeError);

    unsubscribe();
    const publicationCount = publications.length;
    await h.scm.refresh();
    expect(publications).toHaveLength(publicationCount);
  });

  it('returns byte-honest HEAD/index/working/empty blobs as defensive copies', async () => {
    const h = await harness();
    const snapshot = h.scm.snapshot();
    const staged = await h.scm.diff(findChange(snapshot, MIXED, 'staged'));
    const working = await h.scm.diff(findChange(snapshot, MIXED, 'working'));
    const untracked = await h.scm.diff(findChange(snapshot, UNTRACKED, 'working'));

    expectDiff(staged, {
      original: { source: 'head', bytes: INITIAL_MIXED },
      modified: { source: 'index', bytes: STAGED_MIXED },
    });
    expectDiff(working, {
      original: { source: 'index', bytes: STAGED_MIXED },
      modified: { source: 'working', bytes: WORKING_MIXED },
    });
    expectDiff(untracked, {
      original: { source: 'empty', bytes: new Uint8Array() },
      modified: { source: 'working', bytes: UNTRACKED_BYTES },
    });

    staged.original.bytes.fill(77);
    staged.modified.bytes.fill(78);
    working.original.bytes.fill(79);
    working.modified.bytes.fill(80);
    untracked.modified.bytes.fill(81);

    const stagedAgain = await h.scm.diff(findChange(h.scm.snapshot(), MIXED, 'staged'));
    const workingAgain = await h.scm.diff(findChange(h.scm.snapshot(), MIXED, 'working'));
    const untrackedAgain = await h.scm.diff(findChange(h.scm.snapshot(), UNTRACKED, 'working'));
    expectDiff(stagedAgain, {
      original: { source: 'head', bytes: INITIAL_MIXED },
      modified: { source: 'index', bytes: STAGED_MIXED },
    });
    expectDiff(workingAgain, {
      original: { source: 'index', bytes: STAGED_MIXED },
      modified: { source: 'working', bytes: WORKING_MIXED },
    });
    expectDiff(untrackedAgain, {
      original: { source: 'empty', bytes: new Uint8Array() },
      modified: { source: 'working', bytes: UNTRACKED_BYTES },
    });
    expect(stagedAgain.original.bytes).not.toBe(staged.original.bytes);
    expect(stagedAgain.modified.bytes).not.toBe(staged.modified.bytes);
    expect(workingAgain.original.bytes).not.toBe(working.original.bytes);
    expect(workingAgain.modified.bytes).not.toBe(working.modified.bytes);
    expect(await h.vfs.readFile(ownerPath(MIXED))).toEqual(WORKING_MIXED);
  });

  it('covers add/modify/delete across staged/working with real Git byte sources', async () => {
    const h = await diffMatrixHarness();
    const snapshot = h.scm.snapshot();

    expect(snapshot.changes).toHaveLength(DIFF_MATRIX.length);
    for (const testCase of DIFF_MATRIX) {
      const change = findChange(snapshot, testCase.path, testCase.area);
      expect(change).toEqual({
        path: testCase.path,
        code: testCase.code,
        area: testCase.area,
      });
      const first = await h.scm.diff(change);
      expectDiff(first, { original: testCase.original, modified: testCase.modified });

      first.original.bytes.fill(201);
      first.modified.bytes.fill(202);
      const second = await h.scm.diff(change);
      expectDiff(second, { original: testCase.original, modified: testCase.modified });
      expect(second.original.bytes).not.toBe(first.original.bytes);
      expect(second.modified.bytes).not.toBe(first.modified.bytes);
    }
  });

  it('stages, unstages, discards and commits through real Git before publishing refreshed state', async () => {
    const h = await harness();
    const publications: PlaygroundScmSnapshot[] = [];
    h.scm.subscribe((snapshot) => publications.push(snapshot));

    await h.scm.stage(DISCARD);
    const afterStage = await expectExactSnapshot(h, [
      expectedChange(DISCARD, 'M ', 'staged'),
      expectedChange(MIXED, 'MM', 'staged'),
      expectedChange(MIXED, 'MM', 'working'),
      expectedChange(UNTRACKED, '??', 'working'),
    ]);
    expect(publications.at(-1)).toBe(afterStage);

    await h.scm.unstage(MIXED);
    const afterUnstage = await expectExactSnapshot(h, [
      expectedChange(DISCARD, 'M ', 'staged'),
      expectedChange(MIXED, ' M', 'working'),
      expectedChange(UNTRACKED, '??', 'working'),
    ]);
    expect(publications.at(-1)).toBe(afterUnstage);

    await h.scm.discard(MIXED);
    const afterDiscard = await expectExactSnapshot(h, [
      expectedChange(DISCARD, 'M ', 'staged'),
      expectedChange(UNTRACKED, '??', 'working'),
    ]);
    expect(publications.at(-1)).toBe(afterDiscard);
    expect(await h.vfs.readFile(ownerPath(MIXED))).toEqual(INITIAL_MIXED);

    const oid = await h.scm.commit('SCM contract commit');
    expect(oid).toMatch(/^[0-9a-f]{40}$/);
    expect(oid).toBe(await h.git.resolveRef('HEAD'));
    const afterCommit = await expectExactSnapshot(h, [expectedChange(UNTRACKED, '??', 'working')]);
    expect(publications.at(-1)).toBe(afterCommit);
    expect(afterCommit.history).toHaveLength(2);
    expect(afterCommit.history[0]).toMatchObject({
      oid,
      message: 'SCM contract commit\n',
      author: COMMIT_IDENTITY,
      committer: COMMIT_IDENTITY,
    });
  });

  it('rejects untracked discard loudly before changing either worktree or Git metadata', async () => {
    const h = await harness();
    const treeBefore = await treeSnapshot(h.vfs);
    const statusBefore = await statusSnapshot(h.git);
    const snapshotBefore = h.scm.snapshot();

    await expect(h.scm.discard(UNTRACKED)).rejects.toThrow(/untracked/i);

    expect(await treeSnapshot(h.vfs)).toEqual(treeBefore);
    expect(await statusSnapshot(h.git)).toEqual(statusBefore);
    expect(h.scm.snapshot()).toBe(snapshotBefore);
  });

  it('rejects physical-owner, foreign, non-normalized and .git paths before any effect', async () => {
    const h = await harness();
    const treeBefore = await treeSnapshot(h.vfs);
    const statusBefore = await statusSnapshot(h.git);
    const snapshotBefore = h.scm.snapshot();
    const invalidPaths = [
      ownerPath(MIXED),
      FOREIGN_OWNER_FILE,
      '/src/../mixed.bin',
      '/.git/config',
    ] as const;

    for (const path of invalidPaths) {
      const forged = expectedChange(path, 'MM', 'working');
      await expect(h.scm.diff(forged)).rejects.toBeInstanceOf(TypeError);
      await expect(h.scm.stage(path)).rejects.toBeInstanceOf(TypeError);
      await expect(h.scm.unstage(path)).rejects.toBeInstanceOf(TypeError);
      await expect(h.scm.discard(path)).rejects.toBeInstanceOf(TypeError);
    }

    expect(await treeSnapshot(h.vfs)).toEqual(treeBefore);
    expect(await statusSnapshot(h.git)).toEqual(statusBefore);
    expect(h.scm.snapshot()).toBe(snapshotBefore);
  });
});
