import { describe, expect, it } from 'vitest';
import { makeGit } from '../src/git.ts';
import { gitFsOf, memoryVfs, syncOf } from './memory-fs.ts';

const ID = { name: 'T', email: 't@e.com', timestamp: 1_600_000_000, timezoneOffset: 0 };

async function repo(gitignore: string | null, commit = true) {
  const vfs = memoryVfs();
  await vfs.mkdir('/r', { recursive: true });
  const g = makeGit({ fs: gitFsOf(vfs), dir: '/r' });
  await g.init();
  await vfs.writeFile('/r/keep.txt', 'keep\n');
  await g.add('keep.txt');
  if (gitignore !== null) {
    await vfs.writeFile('/r/.gitignore', gitignore);
    await g.add('.gitignore');
  }
  if (commit) await g.commit({ message: 'base', author: ID, committer: ID });
  return { vfs, g };
}

const statusOf = async (g: ReturnType<typeof makeGit>): Promise<string> =>
  JSON.stringify(await g.status());

// Oracle: `status()` itself. A skipped path leaves status unchanged under any write below it.
describe('statusSkips mirrors statusMatrix pruning', () => {
  it('does not trust info/exclude through a gitdir file that status does not read', async () => {
    const { vfs, g } = await repo(null);
    syncOf(vfs).renameSync('/r/.git', '/metadata');
    await vfs.writeFile('/r/.git', 'gitdir: /metadata\n');
    await vfs.mkdir('/metadata/info', { recursive: true });
    await vfs.writeFile('/metadata/info/exclude', 'generated\n');
    const skip = await g.statusSkips('generated');
    await vfs.mkdir('/r/generated', { recursive: true });
    await vfs.writeFile('/r/generated/x', 'x');
    expect(await g.status()).toContainEqual(
      expect.objectContaining({ filepath: 'generated/x', status: '020' }),
    );
    expect(skip).toBe(false);
  });

  it('skips an ignored untracked directory: writes below never change status', async () => {
    const { vfs, g } = await repo('node_modules\n');
    await vfs.mkdir('/r/node_modules/dep', { recursive: true });
    const before = await statusOf(g);
    expect(await g.statusSkips('node_modules')).toBe(true);
    await vfs.writeFile('/r/node_modules/dep/index.js', 'x');
    await vfs.writeFile('/r/node_modules/.gitignore', '!*\n');
    expect(await statusOf(g)).toBe(before);
  });

  it('a dir-only pattern skips the children, not the directory name itself', async () => {
    const { vfs, g } = await repo('node_modules/\n');
    await vfs.mkdir('/r/node_modules/dep', { recursive: true });
    const before = await statusOf(g);
    expect(await g.statusSkips('node_modules')).toBe(false);
    expect(await g.statusSkips('node_modules/dep')).toBe(true);
    expect(await g.statusSkips('node_modules/top.js')).toBe(true);
    await vfs.writeFile('/r/node_modules/dep/index.js', 'x');
    await vfs.writeFile('/r/node_modules/top.js', 'x');
    expect(await statusOf(g)).toBe(before);
  });

  it('skips an ignored untracked file; a tracked or unignored path is reported', async () => {
    const { vfs, g } = await repo('*.log\n');
    expect(await g.statusSkips('app.log')).toBe(true);
    const before = await statusOf(g);
    await vfs.writeFile('/r/app.log', 'noise');
    expect(await statusOf(g)).toBe(before);
    expect(await g.statusSkips('keep.txt')).toBe(false);
    expect(await g.statusSkips('dist')).toBe(false);
    await vfs.mkdir('/r/dist', { recursive: true });
    await vfs.writeFile('/r/dist/out.js', 'x');
    expect(await statusOf(g)).not.toBe(before);
  });

  it('a path tracked in the index or in HEAD is not skipped though ignored', async () => {
    const { vfs, g } = await repo('vendor\n');
    await vfs.mkdir('/r/vendor', { recursive: true });
    await vfs.writeFile('/r/vendor/lib.js', 'v1');
    await g.add('vendor/lib.js', { force: true });
    expect(await g.statusSkips('vendor')).toBe(false);
    await g.commit({ message: 'vendor', author: ID, committer: ID });
    expect(await g.statusSkips('vendor/')).toBe(false);
    await g.remove('vendor/lib.js');
    expect(await g.statusSkips('vendor')).toBe(false);
    const before = await statusOf(g);
    await vfs.writeFile('/r/vendor/lib.js', 'v2');
    expect(await statusOf(g)).not.toBe(before);
  });

  it('works in a repository without commits and treats .git as skipped', async () => {
    const { vfs, g } = await repo('build\n', false);
    await vfs.mkdir('/r/build', { recursive: true });
    expect(await g.statusSkips('build')).toBe(true);
    expect(await g.statusSkips('.git')).toBe(true);
    const before = await statusOf(g);
    await vfs.writeFile('/r/build/a.js', 'x');
    expect(await statusOf(g)).toBe(before);
  });
});
