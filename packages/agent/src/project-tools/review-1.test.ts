import { ProjectFileOperationError } from '@riftydev/workbench';
import { describe, expect, it } from 'vitest';
import { memoryProject } from '../fixtures/memory-project.ts';
import { ProjectToolError, applyPatch, glob, grep, list } from './index.ts';

// PR #522 review round 1 (№3, №5, №7): RED before the fixes.
const edit = (name: string, from: string, to: string) =>
  `--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-${from}\n+${to}\n`;

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
}

describe('applyPatch says only what it knows about the failed write (№3, round 2 S1)', () => {
  // A host's `mutationOutcome` may describe another operation (a parent mkdir): never read it.
  // `written` is 'unknown' for any host failure; the host's error stays in `error`.
  it.each([
    ['applied', 'unknown', 'B\n'],
    ['unknown', 'unknown', 'B\n'],
    [null, 'unknown', 'b\n'],
  ] as const)('Workbench mutationOutcome %s → written %s', async (mutationOutcome, written, b) => {
    const fail = async (path: string) => {
      if (path === '/work/b.txt')
        throw new ProjectFileOperationError({
          operation: 'writeFile',
          path: '/b.txt',
          mutationOutcome,
        });
    };
    const { project, vfs } = await memoryProject(
      { '/work/a.txt': 'a\n', '/work/b.txt': 'b\n' },
      mutationOutcome === null ? { beforeChange: fail } : { afterChange: fail },
    );
    const outcome = await applyPatch(project, edit('a.txt', 'a', 'A') + edit('b.txt', 'b', 'B'));
    expect(outcome).toMatchObject({ ok: false, applied: ['a.txt'], path: 'b.txt', written });
    if (outcome.ok) throw new Error('unreachable');
    expect(outcome.error).toBeInstanceOf(ProjectFileOperationError);
    expect(outcome.error).toMatchObject({ mutationOutcome });
    expect(await vfs.readFileText('/work/b.txt')).toBe(b);
  });

  it('a host error without an outcome is unknown; a refused stale file was not written', async () => {
    const failing = await memoryProject(
      { '/work/a.txt': 'a\n' },
      {
        async beforeChange() {
          throw new Error('EIO');
        },
      },
    );
    expect(await applyPatch(failing.project, edit('a.txt', 'a', 'A'))).toMatchObject({
      ok: false,
      written: 'unknown',
    });
    const stale = await memoryProject(
      { '/work/a.txt': 'a\n' },
      {
        async beforeChange() {
          await stale.vfs.writeFile('/work/a.txt', 'edited\n');
        },
      },
    );
    expect(await applyPatch(stale.project, edit('a.txt', 'a', 'A'))).toMatchObject({
      ok: false,
      written: 'no',
    });
  });
});

describe('every caller-provoked failure is a ProjectToolError (№5)', () => {
  it.each([
    ['list of a missing path', (p) => list(p, 'missing'), 'path-missing'],
    ['list of a file', (p) => list(p, 'a.txt'), 'not-a-directory'],
    ['list outside the root', (p) => list(p, '../x'), 'path-outside-root'],
    ['grep outside the root', (p) => grep(p, { pattern: 'x', path: '../x' }), 'path-outside-root'],
    ['grep with an invalid regexp', (p) => grep(p, { pattern: '(' }), 'grep-pattern-invalid'],
    ['patch outside the root', (p) => applyPatch(p, edit('../x', 'a', 'b')), 'path-outside-root'],
    ['a path with NUL', (p) => list(p, 'a\0b'), 'path-invalid'],
    ['glob over 64 KiB', (p) => glob(p, 'a'.repeat(70_000)), 'glob-pattern-invalid'],
    [
      'glob nesting extglob deeply',
      (p) => glob(p, `${'+('.repeat(2000)}a${')'.repeat(2000)}`),
      'glob-pattern-invalid',
    ],
  ] as const satisfies readonly (readonly [
    string,
    (project: Awaited<ReturnType<typeof memoryProject>>['project']) => Promise<unknown>,
    string,
  ])[])('%s', async (_name, call, code) => {
    const { project } = await memoryProject({ '/work/a.txt': 'a\n' });
    const error = await caught(call(project));
    expect(error).toBeInstanceOf(ProjectToolError);
    expect(error).toMatchObject({ code });
  });
});

describe('capped is reported only when something was left out (№7)', () => {
  it('exactly 2000 entries are not capped; 2001 are', async () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 2000; index++) many[`/work/f${index}`] = '';
    expect(await list((await memoryProject(many)).project)).toMatchObject({ capped: false });
    expect(await glob((await memoryProject(many)).project, '*')).toMatchObject({ capped: false });
    many['/work/node_modules/x'] = '';
    expect(await list((await memoryProject(many)).project)).toMatchObject({ capped: false });
    many['/work/extra'] = '';
    const over = await list((await memoryProject(many)).project);
    expect(over).toMatchObject({ capped: true });
    expect(over.entries).toHaveLength(2000);
  });

  it('exactly 500 matches are not capped; 501 are', async () => {
    const many: Record<string, string> = {};
    for (let index = 0; index < 500; index++) many[`/work/f${index}.txt`] = 'hit\n';
    many['/work/zz.txt'] = 'miss\n';
    const exact = await grep((await memoryProject(many)).project, { pattern: 'hit' });
    expect(exact.capped).toBe(false);
    expect(exact.matches).toHaveLength(500);
    many['/work/zz.txt'] = 'hit\n';
    const over = await grep((await memoryProject(many)).project, { pattern: 'hit' });
    expect(over.capped).toBe('matches');
    expect(over.matches).toHaveLength(500);
  });
});
