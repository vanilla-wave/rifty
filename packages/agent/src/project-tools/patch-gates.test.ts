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

  // Review round 7 (F1): the gate fires only when a copy line names this diff's paths.
  describe('copy lines that do not name the diff', () => {
    const plainRename = '--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n';
    const renamed = [
      { path: 'n.txt', action: 'write', content: 'A\nb\n' },
      { path: 'x.txt', action: 'delete' },
    ];
    it.each([
      ['prose above a plain rename', `copy to the new name:\n${plainRename}`],
      [
        'prose above a git rename',
        `copy from the old one:\ndiff --git a/x.txt b/n.txt\nsimilarity index 90%\nrename from x.txt\nrename to n.txt\n${plainRename}`,
      ],
      ['a copy line naming other paths', `copy from y.txt\ncopy to m.txt\n${plainRename}`],
    ])('%s: as main', (_name, patch) => {
      expect(planUnifiedPatch(patch, read)).toEqual(renamed);
    });

    // `/dev/null` on either side: not rename-shaped, so a copy line naming the other side is prose.
    it.each([
      [
        'a create',
        'copy from x.txt\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n',
        [{ path: 'n.txt', action: 'write', content: 'n\n' }],
      ],
      [
        'a create of the path a copy line names',
        'copy to n.txt\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n',
        [{ path: 'n.txt', action: 'write', content: 'n\n' }],
      ],
      [
        'a delete',
        'copy to x.txt\n--- a/y.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-p\n',
        [{ path: 'y.txt', action: 'delete' }],
      ],
      [
        'a delete of the path a copy line names',
        'copy from y.txt\n--- a/y.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-p\n',
        [{ path: 'y.txt', action: 'delete' }],
      ],
    ])('a copy line above %s: as main', (_name, patch, result) => {
      expect(planUnifiedPatch(patch, read)).toEqual(result);
    });

    // Known limitation (ADR-0582 §3): a copy whose lines are separated from its diff by another
    // file diff is not seen; the later rename deletes the source, as on main.
    it('copy lines apply to the next file diff only', () => {
      expect(
        planUnifiedPatch(
          `copy from x.txt\ncopy to n.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n${plainRename}`,
          read,
        ),
      ).toEqual([{ path: 'y.txt', action: 'write', content: 'P\n' }, ...renamed]);
    });

    it('a copy line naming the diff still throws, one line suffices, quoted or not', () => {
      for (const lines of [
        'copy from x.txt\n',
        'copy to n.txt\n',
        'copy from ./x.txt\ncopy to d/../n.txt\n',
        'copy from "x.txt"\n',
        'copy to "\\156.txt"\n',
      ]) {
        const error = rejection(`${lines}--- a/x.txt\n+++ b/n.txt\n${body}`);
        expect(error).toBeInstanceOf(NotImplementedError);
      }
    });
  });

  // A pure copy beside another diff: main lost it with ok (ADR-0582 §3, no lost edit).
  it('a copy header in a git header throws, whatever it names', () => {
    for (const patch of [
      `diff --git a/y.txt b/m.txt\nsimilarity index 100%\ncopy from y.txt\ncopy to m.txt\n--- a/x.txt\n+++ b/n.txt\n${body}`,
      `diff --git a/x.txt b/x.txt\ncopy from somewhere else\n--- a/x.txt\n+++ b/x.txt\n${body}`,
    ]) {
      const error = rejection(patch);
      expect(error).toBeInstanceOf(NotImplementedError);
      expect((error as Error).message).toContain('agent.apply_patch.copy');
    }
  });

  // `git diff --no-prefix` under a directory `a/`: main strips `a/` from the header, the copy line
  // keeps it — the gate compares both spellings.
  it('a --no-prefix copy under a directory a/ throws', () => {
    const files2: Record<string, string> = { 'x.txt': 'a\nb\n', 'a/x.txt': 'a\nb\n' };
    const tail = `--- a/x.txt\n+++ a/n.txt\n${body}`;
    for (const patch of [
      `diff --git a/x.txt a/n.txt\nsimilarity index 50%\ncopy from a/x.txt\ncopy to a/n.txt\n${tail}`,
      `copy from a/x.txt\ncopy to a/n.txt\n${tail}`,
    ]) {
      let error: unknown;
      try {
        planUnifiedPatch(patch, (path) => files2[path] ?? null);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(NotImplementedError);
    }
  });
});
