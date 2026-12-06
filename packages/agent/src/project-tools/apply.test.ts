import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { ProjectToolError, applyPatch } from './index.ts';

const edit = (name: string, from: string, to: string) =>
  `--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-${from}\n+${to}\n`;

async function rejection(promise: Promise<unknown>): Promise<ProjectToolError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ProjectToolError)) throw new Error(`expected ProjectToolError: ${error}`);
  return error;
}

describe('applyPatch', () => {
  it('writes, creates and deletes; reports the planned changes', async () => {
    const { project, vfs } = await memoryProject({ '/work/a.txt': 'a\n', '/work/b.txt': 'b\n' });
    const outcome = await applyPatch(
      project,
      [
        edit('a.txt', 'a', 'A'),
        '--- /dev/null\n+++ b/d/c.txt\n@@ -0,0 +1 @@\n+c\n',
        '--- a/b.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-b\n',
      ].join(''),
    );
    expect(outcome).toEqual({
      ok: true,
      changes: [
        { path: 'a.txt', action: 'write', content: 'A\n' },
        { path: 'd/c.txt', action: 'write', content: 'c\n' },
        { path: 'b.txt', action: 'delete' },
      ],
    });
    expect(await vfs.readFileText('/work/a.txt')).toBe('A\n');
    expect(await vfs.readFileText('/work/d/c.txt')).toBe('c\n');
    expect(await vfs.exists('/work/b.txt')).toBe(false);
  });

  it('checks every hunk it reads before the first write', async () => {
    const { project, vfs } = await memoryProject({ '/work/a.txt': 'a\n', '/work/b.txt': 'b\n' });
    const error = await rejection(
      applyPatch(project, edit('a.txt', 'a', 'A') + edit('b.txt', 'nope', 'B')),
    );
    expect(error).toMatchObject({
      code: 'patch-hunk-mismatch',
      path: 'b.txt',
      hunk: '@@ -1 +1 @@',
      message: 'hunk @@ -1 +1 @@ does not match the current content of b.txt',
    });
    expect(await vfs.readFileText('/work/a.txt')).toBe('a\n');
  });

  it.each([
    ['--- a/gone.txt\n+++ b/gone.txt\n@@ -1 +1 @@\n-a\n+b\n', 'patch-file-missing', 'gone.txt'],
    ['--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+a\n', 'patch-file-exists', 'a.txt'],
    ['--- a/a.txt/x\n+++ b/a.txt/x\n@@ -1 +1 @@\n-a\n+b\n', 'not-a-directory', '/work/a.txt'],
    ['--- a/d\n+++ b/d\n@@ -1 +1 @@\n-a\n+b\n', 'not-a-file', '/work/d'],
  ])('%j → %s', async (patch, code, path) => {
    const { project } = await memoryProject({ '/work/a.txt': 'a\n', '/work/d/x': 'x\n' });
    expect(await rejection(applyPatch(project, patch))).toMatchObject({ code, path });
  });

  it('refuses a file changed since validation and reports earlier writes', async () => {
    const { project, vfs } = await memoryProject(
      { '/work/a.txt': 'a\n', '/work/b.txt': 'b\n', '/work/c.txt': 'c\n' },
      {
        async beforeChange(path) {
          if (path === '/work/b.txt') await vfs.writeFile('/work/b.txt', 'edited\n');
        },
      },
    );
    const outcome = await applyPatch(
      project,
      edit('a.txt', 'a', 'A') + edit('b.txt', 'b', 'B') + edit('c.txt', 'c', 'C'),
    );
    expect(outcome).toMatchObject({ ok: false, applied: ['a.txt'], path: 'b.txt' });
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.error).toBeInstanceOf(ProjectToolError);
    expect(outcome.error).toMatchObject({ code: 'patch-changed', path: 'b.txt' });
    expect(await vfs.readFileText('/work/a.txt')).toBe('A\n');
    expect(await vfs.readFileText('/work/b.txt')).toBe('edited\n');
    expect(await vfs.readFileText('/work/c.txt')).toBe('c\n');
  });

  it('reports partial writes when the host fails', async () => {
    const failure = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    const { project, vfs } = await memoryProject(
      { '/work/a.txt': 'a\n', '/work/b.txt': 'b\n' },
      {
        async beforeChange(path) {
          if (path === '/work/b.txt') throw failure;
        },
      },
    );
    const outcome = await applyPatch(project, edit('a.txt', 'a', 'A') + edit('b.txt', 'b', 'B'));
    expect(outcome).toEqual({
      ok: false,
      applied: ['a.txt'],
      path: 'b.txt',
      written: 'unknown',
      error: failure,
    });
    expect(await vfs.readFileText('/work/b.txt')).toBe('b\n');
  });

  it('propagates a host read failure before any write', async () => {
    const failure = new Error('EIO');
    const { project, vfs } = await memoryProject(
      { '/work/a.txt': 'a\n', '/work/b.txt': 'b\n' },
      { read: (path, next) => (path === '/work/b.txt' ? Promise.reject(failure) : next()) },
    );
    await expect(
      applyPatch(project, edit('a.txt', 'a', 'A') + edit('b.txt', 'b', 'B')),
    ).rejects.toBe(failure);
    expect(await vfs.readFileText('/work/a.txt')).toBe('a\n');
  });
});

// Class C (review round 3): one canonical path per file, however a diff spells it — generated
// from one path, every pair of spellings.
describe('applyPatch keys every spelling of a file to one path', () => {
  const spellings = [
    ...['src/x.ts', 'src/./x.ts', 'src//x.ts', 'd/../src/x.ts', 'src/x.ts/'].flatMap((path) => [
      path,
      `./${path}`,
      `a/${path}`,
    ]),
    '/work/src/x.ts',
  ];
  const body = (from: string, to: string) => `@@ -1 +1 @@\n-${from}\n+${to}\n`;
  const pairs = spellings.flatMap((one) =>
    spellings.filter((two) => two !== one).map((two) => [one, two] as const),
  );

  it.each(pairs)('%s and %s in two diffs: rejected, nothing written', async (one, two) => {
    const { project, vfs } = await memoryProject({ '/work/src/x.ts': 'x\n' });
    const patch = `--- ${one}\n+++ ${one}\n${body('x', 'y')}--- ${two}\n+++ ${two}\n${body('y', 'z')}`;
    await expect(applyPatch(project, patch)).rejects.toMatchObject({ code: 'patch-path-repeated' });
    expect(await vfs.readFileText('/work/src/x.ts')).toBe('x\n');
  });

  it.each(pairs)('--- %s / +++ %s: one edit of src/x.ts', async (one, two) => {
    const { project, vfs } = await memoryProject({ '/work/src/x.ts': 'x\n' });
    const outcome = await applyPatch(project, `--- ${one}\n+++ ${two}\n${body('x', 'y')}`);
    // The change keeps the diff's spelling of the new path, as main reported it.
    expect(outcome).toMatchObject({ ok: true, changes: [{ action: 'write', content: 'y\n' }] });
    expect(outcome.ok && outcome.changes).toHaveLength(1);
    expect(await vfs.readFileText('/work/src/x.ts')).toBe('y\n');
    expect((await vfs.readdir('/work/src')).map((entry) => entry.name)).toEqual(['x.ts']);
  });
});
