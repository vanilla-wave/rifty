/**
 * Faults: `ensureStarterInitialCommit` racing an instant-deps restore
 * (concurrent-same-key / torn-state at the seed boundary);
 * a materialized package tree without a host `.gitignore` entering Starter
 * provenance or an interrupted unborn index (provenance-lie / torn-state /
 * quota-perm-fail at the baseline boundary);
 * `createStarterBaselineFinalizer` vs durability rejection + drifted HEAD
 * (quota-perm-fail / provenance lie at the amend boundary).
 */
import { makeGit, vfsToGitFs } from '@riftydev/git';
import { Shell } from '@riftydev/shell';
import { VfsError, asyncVfs, dirname, syncMirror } from '@riftydev/vfs';
import { installMemoryFs, resetSyncMirror } from '@riftydev/vfs/internal';
import { describe, expect, it, vi } from 'vitest';
import {
  amendStarterGeneratedBaseline,
  createStarterBaselineFinalizer,
  ensureStarterInitialCommit,
} from './git-initial-baseline.ts';

const FINAL_LOCKFILE = '{"lockfileVersion":3,"packages":{}}\n';

function looseObjectPath(root: string, oid: string): string {
  return `${root}/.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
}

async function rejectedValue(run: Promise<unknown>): Promise<unknown> {
  return run.then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** Distinguishes a resolve from a rejection whose VALUE is the exact failure. */
async function settlement(run: Promise<unknown>): Promise<{ rejected: boolean; value: unknown }> {
  return run.then(
    (value) => ({ rejected: false, value }),
    (value: unknown) => ({ rejected: true, value }),
  );
}

describe('starter initial commit ∥ instant-deps restore (fault: concurrent restore churn)', () => {
  it('commits a clean baseline while node_modules + lockfile land mid-walk; amend folds the final lockfile', async () => {
    installMemoryFs();
    try {
      const root = '/projects/race';
      const vfs = asyncVfs();
      if (!vfs) throw new Error('no async vfs');
      const files = {
        [`${root}/.gitignore`]: 'node_modules/\ndist/\n',
        [`${root}/package.json`]: '{"name":"starter"}\n',
        [`${root}/src/main.js`]: 'console.log("baseline");\n',
      };
      for (const [path, content] of Object.entries(files)) {
        await vfs.mkdir(dirname(path), { recursive: true });
        await vfs.writeFile(path, content);
      }

      const restore = (async () => {
        for (let i = 0; i < 120; i++) {
          const pkgDir = `${root}/node_modules/pkg-${i % 12}`;
          await vfs.mkdir(pkgDir, { recursive: true });
          await vfs.writeFile(`${pkgDir}/file-${i}.js`, `module.exports = ${i};\n`);
          if (i === 40) await vfs.writeFile(`${root}/package-lock.json`, '{"lockfileVer');
          if (i === 80) await vfs.writeFile(`${root}/package-lock.json`, FINAL_LOCKFILE);
        }
      })();
      const [initialOid] = await Promise.all([
        ensureStarterInitialCommit(syncMirror(), root),
        restore,
      ]);
      if (initialOid === null) throw new Error('Expected a fresh Starter initial commit');
      await amendStarterGeneratedBaseline(
        syncMirror(),
        root,
        initialOid,
        new TextEncoder().encode(FINAL_LOCKFILE),
      );

      const sh = new Shell({ cwd: root });
      expect((await sh.run('git log --oneline')).stdout.trim().split('\n')).toHaveLength(1);
      expect(await sh.run('git status --porcelain')).toMatchObject({
        exitCode: 0,
        stdout: '',
        stderr: '',
      });
      expect((await sh.run('git show HEAD:package-lock.json')).stdout).toBe(FINAL_LOCKFILE);
      expect((await sh.run('git show HEAD:node_modules/pkg-0/file-0.js')).exitCode).not.toBe(0);
    } finally {
      resetSyncMirror();
    }
  });

  it('excludes a large materialized node_modules tree without relying on a host .gitignore', async () => {
    installMemoryFs();
    try {
      const root = '/projects/no-gitignore';
      const vfs = asyncVfs();
      if (!vfs) throw new Error('no async vfs');
      await vfs.mkdir(`${root}/src`, { recursive: true });
      await vfs.writeFile(`${root}/package.json`, '{"name":"starter"}\n');
      await vfs.writeFile(`${root}/src/main.js`, 'console.log("baseline");\n');
      await vfs.mkdir(`${root}/node_modules-helpers`, { recursive: true });
      await vfs.writeFile(`${root}/node_modules-helpers/keep.js`, 'export {};\n');
      await vfs.mkdir(`${root}/packages/app/node_modules/nested`, { recursive: true });
      await vfs.writeFile(`${root}/packages/app/node_modules/nested/index.js`, 'nested package\n');
      for (let index = 0; index < 120; index += 1) {
        const pkgDir = `${root}/node_modules/pkg-${String(index).padStart(3, '0')}`;
        await vfs.mkdir(pkgDir, { recursive: true });
        await vfs.writeFile(`${pkgDir}/index.js`, `module.exports = ${String(index)};\n`);
      }
      const interrupted = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      await interrupted.init();
      await interrupted.add('node_modules/pkg-000/index.js');
      await interrupted.add('packages/app/node_modules/nested/index.js');
      const writes = vi.spyOn(syncMirror(), 'writeFileSync');

      const initialOid = await ensureStarterInitialCommit(syncMirror(), root);
      if (initialOid === null) throw new Error('Expected a fresh Starter initial commit');
      const indexWrites = writes.mock.calls.filter(([path]) => path === `${root}/.git/index`);
      expect.soft(indexWrites.length).toBeLessThanOrEqual(4);

      const sh = new Shell({ cwd: root });
      expect
        .soft((await sh.run('git show HEAD:src/main.js')).stdout)
        .toBe('console.log("baseline");\n');
      expect
        .soft((await sh.run('git show HEAD:node_modules-helpers/keep.js')).stdout)
        .toBe('export {};\n');
      expect
        .soft((await sh.run('git show HEAD:node_modules/pkg-000/index.js')).exitCode)
        .not.toBe(0);
      expect
        .soft((await sh.run('git show HEAD:packages/app/node_modules/nested/index.js')).exitCode)
        .not.toBe(0);
      // Tracked set proves exclusion without freezing porcelain shape (native
      // git collapses wholly-untracked dirs; rifty's per-file rows are a
      // recorded gap: backlog shell/git-status-porcelain-untracked-dir-collapse).
      const tracked = await makeGit({ fs: vfsToGitFs(syncMirror()), dir: root }).listFiles();
      expect.soft(tracked).toContain('src/main.js');
      expect.soft(tracked).toContain('node_modules-helpers/keep.js');
      expect(tracked.filter((path) => path.split('/').includes('node_modules'))).toEqual([]);
    } finally {
      resetSyncMirror();
    }
  });

  it('[fault: unbounded-read][fault: sibling-drift] preserves Git ignore pruning while staging the baseline', async () => {
    installMemoryFs();
    try {
      const root = '/projects/ignored-build-trees';
      const vfs = asyncVfs();
      if (!vfs) throw new Error('no async vfs');
      await vfs.mkdir(`${root}/src`, { recursive: true });
      await vfs.writeFile(`${root}/.gitignore`, 'dist/\npackages/app/.cache/\n*.log\n');
      await vfs.writeFile(`${root}/package.json`, '{"name":"starter"}\n');
      await vfs.writeFile(`${root}/src/main.js`, 'console.log("baseline");\n');
      for (let index = 0; index < 64; index += 1) {
        const suffix = String(index).padStart(2, '0');
        await vfs.mkdir(`${root}/dist/chunk-${suffix}`, { recursive: true });
        await vfs.writeFile(`${root}/dist/chunk-${suffix}/index.js`, 'ignored build output\n');
        await vfs.mkdir(`${root}/packages/app/.cache/${suffix}`, { recursive: true });
        await vfs.writeFile(`${root}/packages/app/.cache/${suffix}/entry`, 'ignored cache\n');
        await vfs.writeFile(`${root}/debug-${suffix}.log`, 'ignored log\n');
      }
      const reads = vi.spyOn(syncMirror(), 'readFileBytesSync');

      const initialOid = await ensureStarterInitialCommit(syncMirror(), root);
      if (initialOid === null) throw new Error('Expected a fresh Starter initial commit');

      const indexReads = reads.mock.calls.filter(([path]) => path === `${root}/.git/index`);
      expect(indexReads.length).toBeLessThanOrEqual(8);
      const sh = new Shell({ cwd: root });
      expect((await sh.run('git show HEAD:src/main.js')).stdout).toBe('console.log("baseline");\n');
      expect(await sh.run('git status --porcelain')).toMatchObject({ exitCode: 0, stdout: '' });
    } finally {
      resetSyncMirror();
    }
  });

  it('fails loud when an interrupted unborn index cannot be reset', async () => {
    installMemoryFs();
    try {
      const root = '/projects/index-reset-failure';
      const vfs = asyncVfs();
      if (!vfs) throw new Error('no async vfs');
      await vfs.mkdir(root, { recursive: true });
      await vfs.writeFile(`${root}/main.js`, 'console.log("baseline");\n');
      const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      await git.init();
      await git.add('main.js');
      const resetFailure = new Error('injected index permission failure');
      vi.spyOn(syncMirror(), 'rmSync').mockImplementationOnce(() => {
        throw resetFailure;
      });

      const outcome = await settlement(ensureStarterInitialCommit(syncMirror(), root));
      vi.restoreAllMocks();
      const headProbe = await settlement(git.resolveRef('HEAD'));
      expect.soft(outcome.rejected).toBe(true);
      expect.soft(outcome.value).toBe(resetFailure);
      expect.soft(headProbe.rejected).toBe(true);
      await expect(vfs.readFileText(`${root}/main.js`)).resolves.toBe('console.log("baseline");\n');
    } finally {
      resetSyncMirror();
    }
  });

  it('[fault: quota-perm-fail][fault: provenance-lie] preserves existing history and staged state when the main ref read fails', async () => {
    installMemoryFs();
    try {
      const root = '/projects/existing-ref-read-failure';
      const vfs = asyncVfs();
      if (!vfs) throw new Error('no async vfs');
      await vfs.mkdir(`${root}/src`, { recursive: true });
      await vfs.writeFile(`${root}/src/main.js`, 'console.log("baseline");\n');
      const initialOid = await ensureStarterInitialCommit(syncMirror(), root);
      if (initialOid === null) throw new Error('Expected a fresh Starter initial commit');
      const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      await vfs.writeFile(`${root}/src/main.js`, 'console.log("user commit");\n');
      await git.add('src/main.js');
      const identity = {
        name: 'user',
        email: 'user@example.test',
        timestamp: 1_900_000_000,
        timezoneOffset: 0,
      };
      const userOid = await git.commit({
        message: 'User commit',
        author: identity,
        committer: identity,
      });
      await vfs.writeFile(`${root}/src/main.js`, 'console.log("staged edit");\n');
      await git.add('src/main.js');
      const indexBefore = (await vfs.readFile(`${root}/.git/index`)).slice();
      const historyBefore = (await git.log()).map(({ oid }) => oid);
      const failure = new VfsError(
        'EIO',
        `${root}/.git/refs/heads/main`,
        'injected main ref read failure',
      );
      const fs = syncMirror();
      const readFile = fs.readFileBytesSync.bind(fs);
      const read = vi.spyOn(fs, 'readFileBytesSync').mockImplementation((path) => {
        if (path === failure.path) throw failure;
        return readFile(path);
      });

      const rejected = await rejectedValue(ensureStarterInitialCommit(syncMirror(), root));
      read.mockRestore();

      const headAfter = await settlement(git.resolveRef('HEAD'));
      const logAfter = await settlement(git.log().then((l) => l.map(({ oid }) => oid)));
      expect.soft(rejected).toBe(failure);
      expect.soft(headAfter).toEqual({ rejected: false, value: userOid });
      expect.soft(logAfter).toEqual({ rejected: false, value: historyBefore });
      expect(await vfs.readFile(`${root}/.git/index`)).toEqual(indexBefore);
    } finally {
      resetSyncMirror();
    }
  });
});

async function seededStarter(root: string) {
  const vfs = asyncVfs();
  if (!vfs) throw new Error('no async vfs');
  const files = {
    [`${root}/.gitignore`]: 'node_modules/\ndist/\n',
    [`${root}/package.json`]: '{"name":"starter"}\n',
    [`${root}/src/main.js`]: 'console.log("baseline");\n',
  };
  for (const [path, content] of Object.entries(files)) {
    await vfs.mkdir(dirname(path), { recursive: true });
    await vfs.writeFile(path, content);
  }
  const initialOid = await ensureStarterInitialCommit(syncMirror(), root);
  if (initialOid === null) throw new Error('Expected a fresh Starter initial commit');
  await vfs.writeFile(`${root}/package-lock.json`, FINAL_LOCKFILE);
  return { vfs, initialOid };
}

describe('starter baseline finalizer ∥ durability flush (fault: quota-perm-fail, provenance lie)', () => {
  it('[fault: quota-perm-fail][fault: sibling-drift] propagates a main ref read failure before amend', async () => {
    installMemoryFs();
    try {
      const root = '/projects/amend-ref-read-failure';
      const { vfs, initialOid } = await seededStarter(root);
      const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      const indexBefore = (await vfs.readFile(`${root}/.git/index`)).slice();
      const failure = new VfsError(
        'EACCES',
        `${root}/.git/refs/heads/main`,
        'injected amend ref permission failure',
      );
      const fs = syncMirror();
      const readFile = fs.readFileBytesSync.bind(fs);
      const read = vi.spyOn(fs, 'readFileBytesSync').mockImplementation((path) => {
        if (path === failure.path) throw failure;
        return readFile(path);
      });

      const rejected = await rejectedValue(
        amendStarterGeneratedBaseline(
          syncMirror(),
          root,
          initialOid,
          new TextEncoder().encode(FINAL_LOCKFILE),
        ),
      );
      read.mockRestore();

      const headAfter = await settlement(git.resolveRef('HEAD'));
      expect.soft(rejected).toBe(failure);
      expect.soft(headAfter).toEqual({ rejected: false, value: initialOid });
      expect(await vfs.readFile(`${root}/.git/index`)).toEqual(indexBefore);
    } finally {
      resetSyncMirror();
    }
  });

  it('[fault: quota-perm-fail][fault: sibling-drift] propagates an initial commit object read failure before amend', async () => {
    installMemoryFs();
    try {
      const root = '/projects/amend-commit-read-failure';
      const { vfs, initialOid } = await seededStarter(root);
      const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      const indexBefore = (await vfs.readFile(`${root}/.git/index`)).slice();
      const failure = new VfsError(
        'EIO',
        looseObjectPath(root, initialOid),
        'injected initial commit object read failure',
      );
      const fs = syncMirror();
      const readFile = fs.readFileBytesSync.bind(fs);
      const read = vi.spyOn(fs, 'readFileBytesSync').mockImplementation((path) => {
        if (path === failure.path) throw failure;
        return readFile(path);
      });

      const rejected = await rejectedValue(
        amendStarterGeneratedBaseline(
          syncMirror(),
          root,
          initialOid,
          new TextEncoder().encode(FINAL_LOCKFILE),
        ),
      );
      read.mockRestore();

      const headAfter = await settlement(git.resolveRef('HEAD'));
      expect.soft(rejected).toBe(failure);
      expect.soft(headAfter).toEqual({ rejected: false, value: initialOid });
      expect(await vfs.readFile(`${root}/.git/index`)).toEqual(indexBefore);
    } finally {
      resetSyncMirror();
    }
  });

  it('[fault: quota-perm-fail][fault: sibling-drift] propagates an initial tree object read failure before amend', async () => {
    installMemoryFs();
    try {
      const root = '/projects/amend-tree-read-failure';
      const { vfs, initialOid } = await seededStarter(root);
      const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
      const initial = (await git.log({ depth: 1 }))[0];
      if (initial === undefined) throw new Error('Expected a Starter initial commit');
      const indexBefore = (await vfs.readFile(`${root}/.git/index`)).slice();
      const failure = new VfsError(
        'EIO',
        looseObjectPath(root, initial.tree),
        'injected initial tree object read failure',
      );
      const fs = syncMirror();
      const readFile = fs.readFileBytesSync.bind(fs);
      let injected = false;
      const read = vi.spyOn(fs, 'readFileBytesSync').mockImplementation((path) => {
        if (!injected && path === failure.path) {
          injected = true;
          throw failure;
        }
        return readFile(path);
      });

      const rejected = await rejectedValue(
        amendStarterGeneratedBaseline(
          syncMirror(),
          root,
          initialOid,
          new TextEncoder().encode(FINAL_LOCKFILE),
        ),
      );
      read.mockRestore();

      const headAfter = await settlement(git.resolveRef('HEAD'));
      expect.soft(rejected).toBe(failure);
      expect.soft(headAfter).toEqual({ rejected: false, value: initialOid });
      expect(await vfs.readFile(`${root}/.git/index`)).toEqual(indexBefore);
    } finally {
      resetSyncMirror();
    }
  });

  it('[fault: quota-perm-fail][fault: observable-order] preserves transient ref and object errors between preflight and use', async () => {
    installMemoryFs();
    try {
      for (const kind of ['ref', 'commit', 'tree'] as const) {
        const root = `/projects/transient-${kind}-read-failure`;
        const { vfs, initialOid } = await seededStarter(root);
        const git = makeGit({ fs: vfsToGitFs(syncMirror()), dir: root });
        const initial = (await git.log({ depth: 1 }))[0];
        if (initial === undefined) throw new Error('Expected a Starter initial commit');
        const indexBefore = (await vfs.readFile(`${root}/.git/index`)).slice();
        const oid = kind === 'tree' ? initial.tree : initialOid;
        const path = kind === 'ref' ? `${root}/.git/refs/heads/main` : looseObjectPath(root, oid);
        const failure = new VfsError('EIO', path, `injected transient ${kind} read failure`);
        const fs = syncMirror();
        const readFile = fs.readFileBytesSync.bind(fs);
        let matchingReads = 0;
        const read = vi.spyOn(fs, 'readFileBytesSync').mockImplementation((candidate) => {
          if (candidate === path && ++matchingReads === 2) throw failure;
          return readFile(candidate);
        });

        const rejected = await rejectedValue(
          amendStarterGeneratedBaseline(
            syncMirror(),
            root,
            initialOid,
            new TextEncoder().encode(FINAL_LOCKFILE),
          ),
        );
        read.mockRestore();

        const headAfter = await settlement(git.resolveRef('HEAD'));
        expect.soft(rejected, kind).toBe(failure);
        expect.soft(headAfter, kind).toEqual({ rejected: false, value: initialOid });
        expect.soft(await vfs.readFile(`${root}/.git/index`), kind).toEqual(indexBefore);
      }
    } finally {
      resetSyncMirror();
    }
  });

  it('rejects loud when the flush fails after the real amend; repo stays one valid amended commit', async () => {
    installMemoryFs();
    try {
      const root = '/projects/flush-reject';
      const { initialOid } = await seededStarter(root);
      const finalize = createStarterBaselineFinalizer(
        syncMirror(),
        new Map([[root, initialOid]]),
        async () => {
          throw new Error('owner VFS durability flush rejected');
        },
      );
      await expect(finalize(root, new TextEncoder().encode(FINAL_LOCKFILE))).rejects.toThrow(
        'owner VFS durability flush rejected',
      );

      const sh = new Shell({ cwd: root });
      expect((await sh.run('git log --oneline')).stdout.trim().split('\n')).toHaveLength(1);
      expect((await sh.run('git show HEAD:package-lock.json')).stdout).toBe(FINAL_LOCKFILE);
      expect(await sh.run('git status --porcelain')).toMatchObject({ exitCode: 0, stdout: '' });
    } finally {
      resetSyncMirror();
    }
  });

  it('declined amend (drifted HEAD) skips the flush and leaves the generated lock visible', async () => {
    installMemoryFs();
    try {
      const root = '/projects/flush-decline';
      const { initialOid } = await seededStarter(root);
      let flushes = 0;
      const finalize = createStarterBaselineFinalizer(
        syncMirror(),
        new Map([[root, `${initialOid.slice(0, -6)}000000`]]),
        async () => {
          flushes += 1;
        },
      );
      await expect(finalize(root, new TextEncoder().encode(FINAL_LOCKFILE))).resolves.toBe(false);
      expect(flushes).toBe(0);

      const sh = new Shell({ cwd: root });
      expect((await sh.run('git status --porcelain')).stdout).toContain('?? package-lock.json');
      // Consumed OID: a retry can never spoof its way into the baseline.
      await expect(finalize(root, new TextEncoder().encode(FINAL_LOCKFILE))).resolves.toBe(false);
      expect(flushes).toBe(0);
    } finally {
      resetSyncMirror();
    }
  });
});
