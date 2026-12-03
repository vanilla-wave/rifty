import { NotImplementedError } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { ProjectToolError } from './files.ts';
import { planUnifiedPatch } from './patch.ts';

// P1 (ADR-0582 §3): no edit is lost. In every gap after a hunk, a stray line that could be an edit
// rejects the whole patch; one that cannot be an edit leaves the result unchanged. Proven by
// construction over a two-file, two-hunk patch.
const files: Record<string, string> = { 'x.txt': 'a\nb\nc\nd\ne\nf\n', 'y.txt': 'p\nq\nr\ns\n' };
const read = (path: string) => files[path] ?? null;
const sections = [
  ['--- a/x.txt', '+++ b/x.txt'],
  ['@@ -1,2 +1,2 @@', '-a', '+A', ' b'],
  ['@@ -5,2 +5,2 @@', '-e', '+E', ' f'],
  ['--- a/y.txt', '+++ b/y.txt'],
  ['@@ -1,2 +1,2 @@', '-p', '+P', ' q'],
  ['@@ -3,2 +3,2 @@', ' r', '-s', '+S'],
] as const;
const join = (parts: readonly (readonly string[])[]) => `${parts.flat().join('\n')}\n`;
const valid = join(sections);
const hunkEnds = [2, 3, 5, 6]; // section indexes after which a hunk body is complete
const editLike = [' x', '-x', '+x', '@@ bad', '@@ -1 +1 @@', '--- a/z.txt'];
const prose = [
  '',
  'text',
  '```',
  'Index: x.txt',
  '=====',
  'index 1..2 100644',
  'similarity index 90%',
];

function rejection(patch: string): unknown {
  try {
    planUnifiedPatch(patch, read);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('patch grammar', () => {
  it('applies the base patch', () => {
    expect(planUnifiedPatch(valid, read)).toEqual([
      { path: 'x.txt', action: 'write', content: 'A\nb\nc\nd\nE\nf\n' },
      { path: 'y.txt', action: 'write', content: 'P\nq\nr\nS\n' },
    ]);
  });

  const place = (end: number, stray: string) =>
    join([...sections.slice(0, end), [stray], ...sections.slice(end)]);
  // A last `@@ -1 +1 @@` with no body: main read the patch text's final newline as its one context
  // line (a no-op hunk), so that placement is not a lost edit.
  const lastHeader = (end: number, stray: string) =>
    end === sections.length && stray === '@@ -1 +1 @@';
  it.each(
    hunkEnds.flatMap((end) =>
      editLike.filter((stray) => !lastHeader(end, stray)).map((stray) => [end, stray] as const),
    ),
  )('an edit-like stray line after section %i (%j) rejects', (end, stray) => {
    // Rejected whole; a stray valid header may parse the next lines as its body and then fail
    // to match, so any patch-* code.
    const error = rejection(place(end, stray));
    expect(error).toBeInstanceOf(ProjectToolError);
    expect((error as ProjectToolError).code).toMatch(/^patch-/);
  });

  it.each(hunkEnds.flatMap((end) => prose.map((stray) => [end, stray] as const)))(
    'a prose stray line after section %i (%j) changes nothing',
    (end, stray) => {
      expect(planUnifiedPatch(place(end, stray), read)).toEqual(planUnifiedPatch(valid, read));
    },
  );

  it('takes a diff line between file diffs as prose', () => {
    expect(planUnifiedPatch(place(3, 'diff --git a/y.txt b/y.txt'), read)).toEqual(
      planUnifiedPatch(valid, read),
    );
  });

  it('rejects a hunk after a diff line that has no file header', () => {
    expect(rejection(place(2, 'diff --git a/x.txt b/x.txt'))).toMatchObject({
      code: 'patch-malformed',
    });
  });

  it('consumes blank lines at end of input', () => {
    expect(planUnifiedPatch(`${valid}\n\n`, read)).toEqual(planUnifiedPatch(valid, read));
  });

  const hunks = [1, 2, 4, 5];
  it.each(hunks)('hunk in section %i: counts smaller than its body reject', (index) => {
    const header = sections[index]?.[0] ?? '';
    const smaller = header.replace(/,2 \+(\d+),2/, ',1 +$1,1');
    const patch = join(
      sections.map((section, at) => (at === index ? [smaller, ...section.slice(1)] : section)),
    );
    expect(rejection(patch)).toMatchObject({ code: 'patch-malformed' });
  });

  // The last hunk missing its leading context line is completed by the patch text's final newline
  // read as an empty context line (main's reading, B1) — not a truncation.
  it.each(
    hunks
      .flatMap((index) => [1, 2, 3].map((line) => [index, line] as const))
      .filter(([index, line]) => !(index === 5 && line === 1)),
  )('hunk in section %i truncated at body line %i rejects', (index, line) => {
    const patch = join(
      sections.map((section, at) =>
        at === index ? section.filter((_, k) => k !== line) : section,
      ),
    );
    // The next lines may parse as the rest of the body (`--- a/y.txt` as a deletion); the
    // whole patch is rejected either way.
    const error = rejection(patch);
    expect(error).toBeInstanceOf(ProjectToolError);
    expect((error as ProjectToolError).code).toMatch(/^patch-/);
  });

  it('rejects a hunk header before any file header', () => {
    expect(rejection(`@@ -1 +1 @@\n-a\n+A\n${valid}`)).toMatchObject({ code: 'patch-malformed' });
  });
});

describe('patch structure gates (S3)', () => {
  const edit = (name: string) => `--- a/${name}\n+++ b/${name}\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n`;
  const git = (headers: string, body = '') => `diff --git a/x.txt b/n.txt\n${headers}${body}`;
  const renameBody = '--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n';

  it.each([
    ['the same file twice', edit('x.txt') + edit('x.txt')],
    [
      'a rename source edited too',
      edit('x.txt') + git('rename from x.txt\nrename to n.txt\n', renameBody),
    ],
    [
      'a rename target created too',
      `${git('rename from x.txt\nrename to n.txt\n', renameBody)}--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n`,
    ],
  ])('%s → patch-path-repeated', (_name, patch) => {
    expect(rejection(patch)).toMatchObject({ code: 'patch-path-repeated' });
  });

  it.each([
    ['copy', git('copy from x.txt\ncopy to n.txt\n', renameBody), 'agent.apply_patch.copy'],
    ['mode', git('old mode 100644\nnew mode 100755\n'), 'agent.apply_patch.mode'],
    [
      'new executable file',
      'diff --git a/n.txt b/n.txt\nnew file mode 100755\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n',
      'agent.apply_patch.mode',
    ],
    [
      'pure rename',
      git('similarity index 100%\nrename from x.txt\nrename to n.txt\n'),
      'agent.apply_patch.rename-without-hunks',
    ],
    [
      'empty new file',
      'diff --git a/n.txt b/n.txt\nnew file mode 100644\nindex 0000000..e69de29\n',
      'agent.apply_patch.empty-file',
    ],
  ])('git %s → NotImplementedError', (_name, patch, feature) => {
    const error = rejection(patch);
    expect(error).toBeInstanceOf(NotImplementedError);
    expect((error as Error).message).toContain(feature);
  });

  it.each([
    [
      'rename headers that disagree with ---/+++',
      git('rename from q.txt\nrename to n.txt\n', renameBody),
    ],
    ['a quoted path that is not UTF-8', '--- "a/\\377"\n+++ "b/\\377"\n@@ -1 +1 @@\n-a\n+A\n'],
  ])('%s → patch-malformed', (_name, patch) => {
    const error = rejection(patch);
    expect(error).toBeInstanceOf(ProjectToolError);
    expect(error).toMatchObject({ code: 'patch-malformed' });
  });

  it('takes paths as main did: differing ---/+++ rename, a path without a/ is literal', () => {
    expect(planUnifiedPatch(renameBody, read)).toEqual([
      { path: 'n.txt', action: 'write', content: 'A\nb\nc\nd\ne\nf\n' },
      { path: 'x.txt', action: 'delete' },
    ]);
    expect(
      planUnifiedPatch('--- src/x.txt\n+++ src/x.txt\n@@ -1 +1 @@\n-s\n+S\n', (path) =>
        path === 'src/x.txt' ? 's\n' : null,
      ),
    ).toEqual([{ path: 'src/x.txt', action: 'write', content: 'S\n' }]);
  });

  // B1: main read the patch text's final newline as the last hunk's one missing context line.
  it.each([
    ['a\nb\n\nc\n', '@@ -1,3 +1,3 @@\n a\n-b\n+B\n', 'a\nB\n\nc\n'],
    ['a\nb\nc\nd\ne\nf\ng\nh\n', '@@ -7,3 +7,3 @@\n g\n-h\n+H\n', 'a\nb\nc\nd\ne\nf\ng\nH\n'],
  ])('reads the final newline as the missing context line, as main did', (file, hunk, result) => {
    expect(planUnifiedPatch(`--- a/b.txt\n+++ b/b.txt\n${hunk}`, () => file)).toEqual([
      { path: 'b.txt', action: 'write', content: result },
    ]);
  });

  it('reads an empty body line as an empty context line', () => {
    expect(
      planUnifiedPatch(
        '--- a/b.txt\n+++ b/b.txt\n@@ -1,4 +1,4 @@\n a\n\n-b\n+B\n c\n',
        () => 'a\n\nb\nc\n',
      ),
    ).toEqual([{ path: 'b.txt', action: 'write', content: 'a\n\nB\nc\n' }]);
  });

  it('rejects a deleted-file header over a non-deletion and a new-file header over a modification', () => {
    expect(
      rejection(
        'diff --git a/x.txt b/x.txt\ndeleted file mode 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n',
      ),
    ).toMatchObject({ code: 'patch-malformed' });
    expect(
      rejection(
        'diff --git a/x.txt b/x.txt\nnew file mode 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n',
      ),
    ).toMatchObject({ code: 'patch-malformed' });
  });

  it('takes rename old/new as rename from/to, and one rename header that agrees', () => {
    const body = '--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n';
    const renamed = [
      { path: 'n.txt', action: 'write', content: 'A\nb\nc\nd\ne\nf\n' },
      { path: 'x.txt', action: 'delete' },
    ];
    expect(
      planUnifiedPatch(
        `diff --git a/x.txt b/n.txt\nrename old x.txt\nrename new n.txt\n${body}`,
        read,
      ),
    ).toEqual(renamed);
    expect(
      planUnifiedPatch(`diff --git a/x.txt b/n.txt\nrename from x.txt\n${body}`, read),
    ).toEqual(renamed);
  });

  it('rejects a no-newline marker that does not end its side, or before another hunk', () => {
    expect(
      rejection(
        '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n\\ No newline at end of file\n+A\n b\n',
      ),
    ).toMatchObject({ code: 'patch-malformed' });
    expect(
      rejection(
        '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n\\ No newline at end of file\n b\n',
      ),
    ).toMatchObject({ code: 'patch-malformed' });
  });
});
