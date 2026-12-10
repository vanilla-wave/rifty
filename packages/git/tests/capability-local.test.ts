import { expect, it } from 'vitest';
import { makeGit } from '../src/git.ts';
import { gitFsOf, memoryVfs } from './memory-fs.ts';

const AUTHOR = {
  name: 'Test',
  email: 't@example.com',
  timestamp: 1_600_000_000,
  timezoneOffset: 0,
};

it('init→add→commit→log round-trips over the VFS', async () => {
  const vfs = memoryVfs();
  await vfs.mkdir('/repo', { recursive: true });
  const g = makeGit({ fs: gitFsOf(vfs), dir: '/repo' });
  await g.init();
  await vfs.writeFile('/repo/a.txt', 'hello\n');
  await g.add('a.txt');
  const oid = await g.commit({ message: 'first', author: AUTHOR });
  expect(oid).toMatch(/^[0-9a-f]{40}$/);
  const log = await g.log();
  expect(log).toHaveLength(1);
  const [head] = log;
  expect(head?.message.trim()).toBe('first');
  expect(head?.oid).toBe(oid);
  expect(await g.currentBranch()).toBe('main');
});

it('status reflects an untracked then staged file', async () => {
  const vfs = memoryVfs();
  await vfs.mkdir('/r', { recursive: true });
  const g = makeGit({ fs: gitFsOf(vfs), dir: '/r' });
  await g.init();
  await vfs.writeFile('/r/n.txt', 'x');
  const before = await g.status();
  expect(before.find((e) => e.filepath === 'n.txt')).toBeTruthy();
  await g.add('n.txt');
  const after = await g.status();
  expect(after.find((e) => e.filepath === 'n.txt')).toBeTruthy();
});

it('clone over a non-smart-HTTP transport loud-throws NotImplementedError', async () => {
  const vfs = memoryVfs();
  await vfs.mkdir('/r', { recursive: true });
  const g = makeGit({ fs: gitFsOf(vfs), dir: '/r', corsProxy: '' });
  await expect(g.clone({ url: 'ssh://github.com/x/y.git' })).rejects.toThrow(
    /Not implemented: git\.transport\.ssh/,
  );
});
