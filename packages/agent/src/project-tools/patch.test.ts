import { describe, expect, it } from 'vitest';
import { ProjectToolError } from './files.ts';
import { planUnifiedPatch } from './patch.ts';

describe('unified patch validation', () => {
  const read = (path: string) => (path === 'sample.txt' ? 'alpha\nbeta\n' : null);

  it('matches git apply for a zero-context insertion beyond the file', () => {
    expect(
      planUnifiedPatch('--- a/sample.txt\n+++ b/sample.txt\n@@ -100,0 +101 @@\n+wrong\n', read),
    ).toEqual([{ path: 'sample.txt', action: 'write', content: 'alpha\nbeta\nwrong\n' }]);
  });

  it('does not delete unmentioned file content from a partial deletion diff', () => {
    expect(() =>
      planUnifiedPatch('--- a/sample.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-alpha\n', read),
    ).toThrow();
  });

  it('applies complete deletion and exact replacements', () => {
    expect(
      planUnifiedPatch('--- a/sample.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-alpha\n-beta\n', read),
    ).toEqual([{ path: 'sample.txt', action: 'delete' }]);
    expect(
      planUnifiedPatch(
        '--- a/sample.txt\n+++ b/sample.txt\n@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\n',
        read,
      ),
    ).toEqual([{ path: 'sample.txt', action: 'write', content: 'alpha\ngamma\n' }]);
  });

  it('retains the new-side newline when replacing a file without a final newline', () => {
    expect(
      planUnifiedPatch(
        '--- a/sample.txt\n+++ b/sample.txt\n@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n',
        () => 'old',
      ),
    ).toEqual([{ path: 'sample.txt', action: 'write', content: 'new\n' }]);
  });

  // Was a context-free pair (`@@ -1 +1,2 @@ a +added`, `@@ -3 +4 @@ -same +changed`), which
  // git apply rejects (a hunk at line 1 without trailing context must span the whole file); the
  // engine is a strict subset of git (review round 2, S3), so the case carries context now.
  it('carries earlier hunk offsets when later target lines are identical', () => {
    expect(
      planUnifiedPatch(
        '--- a/sample.txt\n+++ b/sample.txt\n@@ -1,2 +1,3 @@\n a\n+added\n same\n@@ -3,2 +4,2 @@\n-same\n+changed\n z\n',
        () => 'a\nsame\nsame\nz\n',
      ),
    ).toEqual([{ path: 'sample.txt', action: 'write', content: 'a\nadded\nsame\nchanged\nz\n' }]);
  });

  it('decodes git quoted UTF-8 paths instead of creating a different filename', () => {
    expect(
      planUnifiedPatch(
        '--- /dev/null\n+++ "b/\\321\\204\\320\\260\\320\\271\\320\\273.txt"\n@@ -0,0 +1 @@\n+text\n',
        () => null,
      ),
    ).toEqual([{ path: 'файл.txt', action: 'write', content: 'text\n' }]);
  });

  it('refuses a mixed text/binary patch before planning a partial success', () => {
    expect(() =>
      planUnifiedPatch(
        '--- a/sample.txt\n+++ b/sample.txt\n@@ -1,2 +1,2 @@\n alpha\n-beta\n+gamma\nGIT binary patch\nliteral 1\n',
        read,
      ),
    ).toThrow(/binary/i);
  });
});

describe('patch error shapes', () => {
  const read = (path: string) => (path === 'a.txt' ? 'x\ny\nx\ny\n' : null);
  it.each([
    ['not a diff', { code: 'patch-malformed', path: undefined, hunk: undefined }],
    ['--- a/a.txt\n+++ b/a.txt\n', { code: 'patch-malformed', path: 'a.txt', hunk: undefined }],
    [
      '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n?x\n',
      { code: 'patch-malformed', path: 'a.txt', hunk: '@@ -1 +1 @@' },
    ],
    [
      '--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n x\n',
      { code: 'patch-malformed', path: 'a.txt', hunk: '@@ -1,3 +1,3 @@' },
    ],
    [
      '--- a/a.txt\n+++ b/a.txt\n@@ -9 +9 @@\n-q\n+z\n',
      { code: 'patch-hunk-mismatch', path: 'a.txt', hunk: '@@ -9 +9 @@' },
    ],
    [
      '--- a/a.txt\n+++ b/a.txt\n@@ -9,2 +9,2 @@\n-x\n+z\n y\n',
      { code: 'patch-hunk-ambiguous', path: 'a.txt', hunk: '@@ -9,2 +9,2 @@' },
    ],
    [
      '--- /dev/null\n+++ b/n.txt\n@@ -1 +1 @@\n-a\n+b\n',
      { code: 'patch-new-file-context', path: 'n.txt', hunk: '@@ -1 +1 @@' },
    ],
    [
      '--- a/a.txt\n+++ /dev/null\n@@ -4 +4,0 @@\n-y\n',
      { code: 'patch-delete-leftover', path: 'a.txt', hunk: undefined },
    ],
    [
      '--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+a\n',
      { code: 'patch-file-exists', path: 'a.txt' },
    ],
    [
      '--- a/b.txt\n+++ b/b.txt\n@@ -1 +1 @@\n-a\n+b\n',
      { code: 'patch-file-missing', path: 'b.txt' },
    ],
  ])('%j', (patch, shape) => {
    let error: unknown;
    try {
      planUnifiedPatch(patch, read);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ProjectToolError);
    expect(error).toMatchObject({ name: 'ProjectToolError', ...shape });
    expect((error as Error).message).not.toContain('apply_patch');
  });
});
