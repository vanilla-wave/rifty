import { NotImplementedError } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { ProjectToolError } from './files.ts';
import { canonicalPatchPath, planUnifiedPatch } from './patch.ts';

// The four gates on main's engine (ADR-0582 §3); everything else is main's (`patch-differential`).
const files: Record<string, string> = { 'x.txt': 'a\nb\n', 'y.txt': 'p\n' };
const read = (path: string) => files[path.replace(/^\.\//, '')] ?? null;
const body = '@@ -1,2 +1,2 @@\n-a\n+A\n b\n';

function rejection(patch: string): unknown {
  try {
    planUnifiedPatch(patch, read);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('patch gates', () => {
  it('copy throws instead of deleting the source', () => {
    const error = rejection(
      `diff --git a/x.txt b/n.txt\ncopy from x.txt\ncopy to n.txt\n--- a/x.txt\n+++ b/n.txt\n${body}`,
    );
    expect(error).toBeInstanceOf(NotImplementedError);
    expect((error as Error).message).toContain('agent.apply_patch.copy');
  });

  it('a rename onto an existing file rejects instead of overwriting it', () => {
    expect(rejection(`--- a/x.txt\n+++ b/y.txt\n${body}`)).toMatchObject({
      code: 'patch-file-exists',
      message: 'cannot create y.txt — it already exists',
    });
    expect(planUnifiedPatch(`--- a/x.txt\n+++ b/n.txt\n${body}`, read)).toEqual([
      { path: 'n.txt', action: 'write', content: 'A\nb\n' },
      { path: 'x.txt', action: 'delete' },
    ]);
  });

  it('a file in two diffs, however spelled, rejects before planning any write', () => {
    expect(
      rejection(`--- a/x.txt\n+++ b/x.txt\n${body}--- a/./x.txt\n+++ b/./x.txt\n${body}`),
    ).toMatchObject({
      code: 'patch-path-repeated',
      path: 'x.txt',
      message: 'x.txt appears twice in the patch',
    });
  });

  it('one file spelled two ways on ---/+++ is one edit, not a rename onto itself', () => {
    expect(planUnifiedPatch(`--- ./x.txt\n+++ b/x.txt\n${body}`, read)).toEqual([
      { path: 'x.txt', action: 'write', content: 'A\nb\n' },
    ]);
  });

  it("a quoted path that is not UTF-8 keeps the decoder error as its cause (main's text)", () => {
    const error = rejection('--- "a/\\377"\n+++ "b/\\377"\n@@ -1 +1 @@\n-a\n+A\n');
    expect(error).toBeInstanceOf(ProjectToolError);
    expect(error).toMatchObject({ code: 'patch-malformed' });
    expect((error as Error).cause).toBeInstanceOf(TypeError);
  });

  // Review round 5 (F1): main deleted the source in every form it read a copy in.
  it.each(
    ['', 'diff -u a/x.txt b/n.txt\n', 'diff -git a/x.txt b/n.txt\n'].flatMap((prefix) =>
      ['copy from x.txt\ncopy to n.txt\n', 'copy from x.txt\n', 'copy to n.txt\n'].flatMap((copy) =>
        [false, true].map((crlf) => [prefix, copy, crlf] as const),
      ),
    ),
  )('copy without diff --git (%j %j crlf %s) throws', (prefix, copy, crlf) => {
    const patch = `${prefix}${copy}--- a/x.txt\n+++ b/n.txt\n${body}`;
    const error = rejection(crlf ? patch.replaceAll('\n', '\r\n') : patch);
    expect(error).toBeInstanceOf(NotImplementedError);
    expect((error as Error).message).toContain('agent.apply_patch.copy');
  });

  it('canonicalises a path: `.` and empty segments dropped, `..` folded', () => {
    expect(canonicalPatchPath('d/../src/./x.ts/')).toBe('src/x.ts');
    expect(canonicalPatchPath('a//b/../c')).toBe('a/c');
    expect(canonicalPatchPath('../x')).toBe('../x');
    expect(canonicalPatchPath('/work/./x')).toBe('/work/x');
    expect(
      rejection(`--- a/x.txt\n+++ b/x.txt\n${body}--- a/d/../x.txt\n+++ b/d/../x.txt\n${body}`),
    ).toMatchObject({
      code: 'patch-path-repeated',
    });
  });

  // Review round 6 (B1): a copy line before a diff of one path is prose, as on main.
  it('a copy-looking line before a single-path diff is prose', () => {
    const read2 = (path: string) => ({ 'x.txt': 'a\nb\n', 'y.txt': 'p\n' })[path] ?? null;
    expect(
      planUnifiedPatch(
        'copy from the helper below into x:\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n',
        read2,
      ),
    ).toEqual([{ path: 'x.txt', action: 'write', content: 'A\nb\n' }]);
    expect(
      planUnifiedPatch(
        '--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\ncopy to clipboard and also:\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n',
        read2,
      ),
    ).toEqual([
      { path: 'x.txt', action: 'write', content: 'A\nb\n' },
      { path: 'y.txt', action: 'write', content: 'P\n' },
    ]);
  });

  it('a copy line belongs to the next file diff only', () => {
    expect(
      planUnifiedPatch(
        `copy from x.txt\n--- a/x.txt\n+++ b/x.txt\n${body}--- a/y.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-p\n+P\n`,
        read,
      ),
    ).toEqual([
      { path: 'x.txt', action: 'write', content: 'A\nb\n' },
      { path: 'n.txt', action: 'write', content: 'P\n' },
      { path: 'y.txt', action: 'delete' },
    ]);
  });

  it("main's missing +++ error comes before the copy gate", () => {
    expect(rejection('copy from x.txt\n--- a/x.txt\nnope\n')).toMatchObject({
      code: 'patch-malformed',
      message: 'malformed patch — "--- a/x.txt" is not followed by a +++ line',
    });
  });
});
