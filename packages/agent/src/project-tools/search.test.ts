import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { ProjectToolError, glob, grep, list } from './index.ts';

const tree = {
  '/work/src/a.ts': 'one TODO\ntwo\n',
  '/work/src/deep/node_modules/x.ts': 'TODO\n',
  '/work/src/deep/b.ts': 'TODO\r\n',
  '/work/node_modules/m/index.ts': 'TODO\n',
  '/work/pkg/dist/out.ts': 'TODO\n',
  '/work/pkg/.git/HEAD': 'TODO\n',
  '/work/bin.dat': Uint8Array.of(84, 79, 68, 79, 0),
  '/work/latin1.txt': Uint8Array.of(84, 79, 68, 79, 0xff),
  '/outside.ts': 'TODO\n',
};

describe('list', () => {
  it('excludes node_modules/.git/dist by basename at any depth', async () => {
    const { project } = await memoryProject(tree);
    const { entries, capped } = await list(project);
    expect(capped).toBe(false);
    expect(entries.map((entry) => entry.path).sort()).toEqual(
      ['bin.dat', 'latin1.txt', 'pkg', 'src', 'src/a.ts', 'src/deep', 'src/deep/b.ts'].sort(),
    );
    expect(entries.find((entry) => entry.path === 'src/deep')?.kind).toBe('dir');
    expect((await list(project, 'src/deep')).entries).toEqual([
      { path: 'src/deep/b.ts', kind: 'file' },
    ]);
  });

  it('stops at 2000 entries, directories included', async () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 1998; index++) many[`/work/d/f${index}`] = '';
    const { project: under } = await memoryProject(many);
    expect(await list(under)).toMatchObject({ capped: false });
    expect((await list(under)).entries).toHaveLength(1999);
    // The bound is reached at the 2000th entry, whether or not more follow (pre-#521 behavior).
    many['/work/z'] = '';
    const { project: exact } = await memoryProject(many);
    expect(await list(exact)).toMatchObject({ capped: true });
    many['/work/y'] = '';
    const { project: over } = await memoryProject(many);
    const capped = await list(over);
    expect(capped.capped).toBe(true);
    expect(capped.entries).toHaveLength(2000);
  });
});

describe('glob', () => {
  it('returns project-relative files, not directories, and the cap flag', async () => {
    const { project } = await memoryProject(tree);
    expect(await glob(project, '**/*.ts')).toEqual({
      paths: ['src/a.ts', 'src/deep/b.ts'],
      capped: false,
    });
    expect(await glob(project, 'src')).toEqual({ paths: [], capped: false });
    expect(await glob(project, 'src/{a,deep/b}.{ts,js}')).toEqual({
      paths: ['src/a.ts', 'src/deep/b.ts'],
      capped: false,
    });
    expect(await glob(project, '[bl]*')).toEqual({
      paths: ['bin.dat', 'latin1.txt'],
      capped: false,
    });
    const many: Record<string, string> = {};
    for (let index = 0; index < 2100; index++) many[`/work/f${index}.txt`] = '';
    const { project: big } = await memoryProject(many);
    const capped = await glob(big, '*.txt');
    expect(capped.capped).toBe(true);
    expect(capped.paths).toHaveLength(2000);
  });
});

describe('grep', () => {
  it('returns structured matches, skipping non-text files', async () => {
    const { project } = await memoryProject(tree);
    expect(await grep(project, { pattern: 'todo', ignoreCase: true })).toEqual({
      matches: [
        { path: 'src/a.ts', line: 1, text: 'one TODO' },
        { path: 'src/deep/b.ts', line: 1, text: 'TODO\r' },
      ],
      capped: false,
    });
    expect(await grep(project, { pattern: 'two', path: 'src/a.ts' })).toEqual({
      matches: [{ path: 'src/a.ts', line: 2, text: 'two' }],
      capped: false,
    });
  });

  it('propagates read failures other than NonTextFileError', async () => {
    const failure = new TypeError('host bug');
    const { project } = await memoryProject(tree, {
      read: (path, next) => (path === '/work/src/a.ts' ? Promise.reject(failure) : next()),
    });
    await expect(grep(project, { pattern: 'TODO' })).rejects.toBe(failure);
  });

  it('names a missing or non-directory search path', async () => {
    const { project } = await memoryProject(tree);
    await expect(grep(project, { pattern: 'x', path: 'missing' })).rejects.toMatchObject({
      constructor: ProjectToolError,
      code: 'path-missing',
      path: '/work/missing',
    });
    await expect(grep(project, { pattern: 'x', path: 'src/a.ts/y' })).rejects.toMatchObject({
      code: 'not-a-directory',
      path: '/work/src/a.ts',
    });
  });

  it('caps at 500 matches, then at the 2000-entry walk', async () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 2100; index++) many[`/work/f${index}.txt`] = 'hit\n';
    const { project } = await memoryProject(many);
    const byMatches = await grep(project, { pattern: 'hit' });
    expect(byMatches.capped).toBe('matches');
    expect(byMatches.matches).toHaveLength(500);
    for (let index = 1; index < 2100; index++) many[`/work/f${index}.txt`] = '';
    const { project: sparse } = await memoryProject(many);
    expect(await grep(sparse, { pattern: 'hit' })).toEqual({
      matches: [{ path: 'f0.txt', line: 1, text: 'hit' }],
      capped: 'entries',
    });
  });
});
