import { expect, it } from 'vitest';
import { makeGit } from '../src/git.ts';
import { gitFsOf, memoryVfs } from './memory-fs.ts';

const ID = { name: 'T', email: 't@e.com', timestamp: 1_600_000_000, timezoneOffset: 0 };

it('status() excludes .gitignore-ignored files (node_modules, *.log, a named file)', async () => {
  const vfs = memoryVfs();
  await vfs.mkdir('/r', { recursive: true });
  const g = makeGit({ fs: gitFsOf(vfs), dir: '/r' });
  await g.init();
  await vfs.writeFile('/r/.gitignore', 'node_modules/\n*.log\nsecret.txt\n');
  await g.add('.gitignore');
  await g.commit({ message: 'ignore', author: ID, committer: ID });

  await vfs.mkdir('/r/node_modules', { recursive: true });
  await vfs.writeFile('/r/node_modules/dep.js', 'module.exports = 1\n');
  await vfs.writeFile('/r/app.log', 'noise\n');
  await vfs.writeFile('/r/secret.txt', 'shh\n');
  await vfs.writeFile('/r/keep.txt', 'tracked-me\n');

  const paths = (await g.status()).map((e) => e.filepath);
  // The only untracked path surfaced is the non-ignored one.
  expect(paths).toContain('keep.txt');
  expect(paths).not.toContain('app.log');
  expect(paths).not.toContain('secret.txt');
  expect(paths.some((p) => p.startsWith('node_modules/'))).toBe(false);
});
