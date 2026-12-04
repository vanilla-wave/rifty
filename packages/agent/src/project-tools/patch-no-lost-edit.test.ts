import { NotImplementedError } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import * as main from '../fixtures/main-apply-patch-004c01d4a.ts';
import { ProjectToolError } from './files.ts';
import { patchLineRoles, planUnifiedPatch } from './patch.ts';

// No edit lost with ok (ADR-0582 §3): readable rows next to the generated differential. P2 rows:
// patches main applied as they plainly ask — still applied, byte-identical. Class rows: main lost
// or skipped part of the patch with ok — now applied whole or rejected before any write.
const files: Record<string, string> = {
  'x.txt': 'a\nb\nc\nd\ne\nf\n',
  'y.txt': 'p\n',
  's.txt': 'a\nb\na\n',
  'm.txt': 'a\n- \nb\n',
  'c.txt': 'a\r\nb\r\n',
  'b.txt': 'a\nb\n\nc\n',
};
const read = (path: string) => files[path] ?? null;
type Result = { changes: unknown[] } | { error: string };

function result(plan: typeof planUnifiedPatch | typeof main.planUnifiedPatch, patch: string) {
  try {
    return { changes: plan(patch, read) };
  } catch (error) {
    if (error instanceof ProjectToolError) return { error: `${error.code}: ${error.message}` };
    return { error: `${(error as Error).name}: ${(error as Error).message}` };
  }
}
const write = (path: string, content: string) => ({
  changes: [{ path, action: 'write', content }],
});
const edit = '--- a/s.txt\n+++ b/s.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n a\n';
const sB = write('s.txt', 'a\nB\na\n');
const two = (between: string) =>
  `--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n${between}@@ -5,2 +5,2 @@\n-e\n+E\n f\n`;

describe('P2: what main applied as asked still applies, the same', () => {
  it.each<[string, string, Result]>([
    [
      'the final newline as the last hunk’s missing (empty) context line',
      '--- a/b.txt\n+++ b/b.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n',
      write('b.txt', 'a\nB\n\nc\n'),
    ],
    ['an over-count by one at EOF', '--- a/s.txt\n+++ b/s.txt\n@@ -2,3 +2,3 @@\n-b\n+B\n a\n', sB],
    [
      'prose starting with diff before the patch (F3a)',
      `diff for the fix:\n\`\`\`diff\n${edit}\`\`\`\n`,
      sB,
    ],
    ['prose starting with diff after the patch (F3c)', `${edit}diff applies cleanly.\nDone.\n`, sB],
    [
      'a blank line and a fence after diff --git (F3b)',
      `\`\`\`diff\ndiff --git a/s.txt b/s.txt\n\n${edit}\`\`\`\n`,
      sB,
    ],
    ['a closing markdown fence', `\`\`\`diff\n${edit}\`\`\`\n`, sB],
    [
      'a format-patch signature',
      `From 1 Mon Sep 17 00:00:00 2001\nSubject: [PATCH] s\n---\n s.txt | 2 +-\n\ndiff --git a/s.txt b/s.txt\nindex 1..2 100644\n${edit}-- \n2.50.0\n\n`,
      sB,
    ],
    [
      'a CRLF format-patch signature on a CRLF file (F2c)',
      '--- a/c.txt\r\n+++ b/c.txt\r\n@@ -1,2 +1,2 @@\r\n-a\r\n+A\r\n b\r\n-- \r\n2.50.0\r\n',
      write('c.txt', 'A\r\nb\r\n'),
    ],
    [
      'a format-patch series: the next mail’s diffstat after the signature',
      `${edit}-- \n2.39.3 (Apple Git-146)\n\nFrom 2 Mon Sep 17 00:00:00 2001\nSubject: [PATCH 2/2] y\n---\n y.txt | 2 +-\n 1 file changed\n\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n`,
      { changes: [...sB.changes, ...write('y.txt', 'P\n').changes] },
    ],
    ['a signature with its space trimmed', `${edit}--\n2.50.0\n`, sB],
    [
      'git log -p of two commits: the second commit message after the first diff',
      `commit 1111\nAuthor: A <a@b>\n\n    first\n\ndiff --git a/s.txt b/s.txt\n${edit}\ncommit 2222\nAuthor: A <a@b>\n\n    second\n    - bullet\n\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n`,
      { changes: [...sB.changes, ...write('y.txt', 'P\n').changes] },
    ],
    [
      'an unsigned format-patch series',
      `${edit}From 2 Mon Sep 17 00:00:00 2001\nSubject: [PATCH 2/2] y\n---\n y.txt | 2 +-\n\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n`,
      { changes: [...sB.changes, ...write('y.txt', 'P\n').changes] },
    ],
    [
      'notes after the closing fence, bullets and rules included',
      `\`\`\`diff\n${edit}\`\`\`\n\nChanges:\n- replaced b with B\n---\n    indented\n`,
      sB,
    ],
    [
      'prose starting with diff -… that is no diff command',
      `diff -u is what I used\nHere:\n${edit}`,
      sB,
    ],
    [
      'hg export: a diff -r line, then the file diff',
      `# HG changeset patch\n# User A\n\nmsg\n\ndiff -r 111 -r 222 s.txt\n${edit}`,
      sB,
    ],
    [
      'an empty hunk inside an edit (F2a)',
      '--- a/s.txt\n+++ b/s.txt\n@@ -2 +2 @@\n-b\n+B\n@@ -3,0 +3,0 @@\n',
      sB,
    ],
    [
      'a git rename whose headers agree with ---/+++',
      'diff --git a/y.txt b/n.txt\nsimilarity index 50%\nrename from y.txt\nrename to n.txt\n--- a/y.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-p\n+P\n',
      { changes: [...write('n.txt', 'P\n').changes, { path: 'y.txt', action: 'delete' }] },
    ],
    ['a GNU diff -u line before its file diff', `diff -u a/s.txt b/s.txt\n${edit}`, sB],
  ])('%s', (_name, patch, expected) => {
    expect(result(main.planUnifiedPatch, patch)).toEqual(expected);
    expect(result(planUnifiedPatch, patch)).toEqual(expected);
  });
});

describe('no edit lost: applied whole, or rejected before any write', () => {
  const xE = write('x.txt', 'A\nb\nc\nd\nE\nf\n');
  const malformed = (message: string) => ({
    error: `patch-malformed: malformed patch — ${message}`,
  });
  const notImplemented = (feature: string) => ({
    error: `NotImplementedError: Not implemented: agent.apply_patch.${feature}`,
  });
  const yP = '--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n';
  it.each<[string, string, Result, Result]>([
    // main's result, then this engine's.
    ['L1 blank line between hunks', two('\n'), write('x.txt', 'A\nb\nc\nd\ne\nf\n'), xE],
    ['L2 prose line between hunks', two('and then\n'), write('x.txt', 'A\nb\nc\nd\ne\nf\n'), xE],
    [
      'L3 header counts smaller than the body',
      '--- a/x.txt\n+++ b/x.txt\n@@ -2,1 +2,1 @@\n b\n-c\n+C\n d\n',
      write('x.txt', 'a\nb\nc\nd\ne\nf\n'),
      malformed('unexpected line "-c" after hunk @@ -2,1 +2,1 @@ (outside its declared counts)'),
    ],
    [
      'L4 invalid @@ line',
      two('@@ invalid @@\n'),
      write('x.txt', 'A\nb\nc\nd\ne\nf\n'),
      malformed('invalid hunk header "@@ invalid @@"'),
    ],
    [
      'L5 diff line between hunks',
      two('diff --git a/x.txt b/x.txt\n'),
      write('x.txt', 'A\nb\nc\nd\ne\nf\n'),
      malformed('hunk "@@ -5,2 +5,2 @@" has no file header (--- / +++) before it'),
    ],
    [
      'a hunk before any file header',
      `@@ -1 +1 @@\n-z\n+Z\n${yP}`,
      write('y.txt', 'P\n'),
      malformed('hunk "@@ -1 +1 @@" has no file header (--- / +++) before it'),
    ],
    [
      'F5 a bare `-- ` after a hunk: a deletion of `- ` the counts did not take',
      '--- a/m.txt\n+++ b/m.txt\n@@ -1 +1 @@\n-a\n+A\n-- \n',
      write('m.txt', 'A\n- \nb\n'),
      malformed('unexpected line "-- " after hunk @@ -1 +1 @@ (outside its declared counts)'),
    ],
    [
      'a bullet after a blank line right after the hunk',
      '--- a/m.txt\n+++ b/m.txt\n@@ -1 +1 @@\n-a\n+A\n\n- done\n',
      write('m.txt', 'A\n- \nb\n'),
      malformed('unexpected line "- done" after hunk @@ -1 +1 @@ (outside its declared counts)'),
    ],
    [
      'a `\\` line after the hunk’s marker',
      `${yP}\\ No newline at end of file\n\\ No newline at end of file\n`,
      write('y.txt', 'P'),
      malformed(
        'unexpected line "\\ No newline at end of file" after hunk @@ -1 +1 @@ (outside its declared counts)',
      ),
    ],
    [
      'L6 edit-like line in a git header',
      'diff --git a/x.txt b/x.txt\n+LOST\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n',
      write('x.txt', 'a\nB\nc\nd\ne\nf\n'),
      malformed('"+LOST" is not a git header line'),
    ],
    [
      'L7 deleted file mode over a modification',
      'diff --git a/x.txt b/x.txt\ndeleted file mode 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n',
      write('x.txt', 'a\nB\nc\nd\ne\nf\n'),
      malformed('"--- a/x.txt" contradicts "deleted file mode 100644"'),
    ],
    [
      'rename headers that disagree with ---/+++',
      'diff --git a/y.txt b/n.txt\nrename from y.txt\nrename to n.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n',
      write('y.txt', 'P\n'),
      malformed('"--- a/y.txt" contradicts "rename to n.txt"'),
    ],
    [
      'L8 pure rename alone',
      'diff --git a/x.txt b/n.txt\nsimilarity index 100%\nrename from x.txt\nrename to n.txt\n',
      { error: 'Error: apply_patch: no file diffs found — expected a standard unified diff' },
      notImplemented('rename'),
    ],
    [
      'L18 pure rename beside another file diff',
      `diff --git a/x.txt b/n.txt\nsimilarity index 100%\nrename from x.txt\nrename to n.txt\ndiff --git a/y.txt b/y.txt\n${yP}`,
      write('y.txt', 'P\n'),
      notImplemented('rename'),
    ],
    [
      'L19 empty new file beside another file diff',
      `diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/y.txt b/y.txt\n${yP}`,
      write('y.txt', 'P\n'),
      notImplemented('empty-file'),
    ],
    [
      'L20 mode change beside another file diff',
      `diff --git a/x.txt b/x.txt\nold mode 100644\nnew mode 100755\ndiff --git a/y.txt b/y.txt\n${yP}`,
      write('y.txt', 'P\n'),
      notImplemented('mode'),
    ],
    [
      'L21 pure copy beside another file diff',
      `diff --git a/x.txt b/n.txt\nsimilarity index 100%\ncopy from x.txt\ncopy to n.txt\ndiff --git a/y.txt b/y.txt\n${yP}`,
      write('y.txt', 'P\n'),
      notImplemented('copy'),
    ],
  ])('%s', (_name, patch, before, now) => {
    expect(result(main.planUnifiedPatch, patch)).toEqual(before);
    expect(result(planUnifiedPatch, patch)).toEqual(now);
  });

  it('gives every line one role: hunk body is body, prose is prose', () => {
    expect(patchLineRoles(`Fix:\ndiff --git a/s.txt b/s.txt\n\n${edit}-- \n2.50.0\n`)).toEqual([
      'prose',
      'header',
      'header',
      'file-header',
      'file-header',
      'hunk-header',
      'body',
      'body',
      'body',
      'body',
      'signature',
      'signature',
      'prose',
    ]);
    expect(() => patchLineRoles('--- a/s.txt\n+++ b/s.txt\n@@ -1 +1 @@\n-a\n+A\n-- \n')).toThrow(
      ProjectToolError,
    );
    expect(() => patchLineRoles('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toThrow(
      NotImplementedError,
    );
  });
});

// Outside review of #527, round 1: rows main and this engine are held to (B1, B2, S2, N2, N3).
describe('review round 1', () => {
  const tree: Record<string, string> = {
    'x.txt': 'a\nb\nc\nd\n',
    'y.txt': 'b\n',
    'old.txt': 'a\nb\n',
    'm.sh': 'p\n',
  };
  function outcome(plan: typeof planUnifiedPatch | typeof main.planUnifiedPatch, patch: string) {
    try {
      return { changes: plan(patch, (path) => tree[path] ?? null) };
    } catch (error) {
      if (error instanceof ProjectToolError) return { error: error.code };
      return { error: `${(error as Error).name}: ${(error as Error).message}` };
    }
  }
  const xA = '--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n';
  const xEdit = { changes: [{ path: 'x.txt', action: 'write', content: 'A\nb\nc\nd\n' }] };
  const fp = (subject: string, body: string) =>
    `From 1 Mon Sep 17 00:00:00 2001\nFrom: A <a@b>\nSubject: [PATCH] ${subject}\n\n---\n x | 0\n\n${body}-- \n2.50.1 (Apple Git-155)\n\n`;
  const missing = (feature: string) => ({
    error: `NotImplementedError: Not implemented: agent.apply_patch.${feature}`,
  });
  it.each<[string, string, unknown]>([
    // B1: a hunk of another file must never land in the previous one.
    [
      'B1 prose and a mangled header between files',
      `${xA}Now y.txt:\n---a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-b\n+B\n`,
      { error: 'patch-malformed' },
    ],
    [
      'B1 a header-less second fence',
      `\`\`\`diff\n${xA}\`\`\`\nIn y.txt:\n\`\`\`diff\n@@ -1,0 +1,1 @@\n+import z\n\`\`\`\n`,
      { error: 'patch-malformed' },
    ],
    // B2: uncounted context only — main's result.
    [
      'B2 one context line over the count',
      '--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n a\n-b\n+B\n c\n',
      { changes: [{ path: 'x.txt', action: 'write', content: 'a\nB\nc\nd\n' }] },
    ],
    ['B2 an indented note right after the hunk', `${xA}    note\n`, xEdit],
    ['B2 a whitespace-only line right after the hunk', `${xA}  \n`, xEdit],
    ['a bullet after a blank line', `${xA}\n- done\n`, xEdit],
    ['a rule after a blank line', `${xA}\n---\n`, xEdit],
    ['a markdown heading after the hunk', `${xA}## Notes\n- done\n`, xEdit],
    ['a markdown heading before the patch', `## Fix\n\n${xA}`, xEdit],
    ['a bullet right after the hunk', `${xA}- done\n`, { error: 'patch-malformed' }],
    ['a rule right after the hunk', `${xA}---\n`, { error: 'patch-malformed' }],
    ['an addition right after the hunk', `${xA}+B\n`, { error: 'patch-malformed' }],
    // N2: `-- ` then a line that is no git version is no signature.
    ['a bare -- then a digit line', `${xA}-- \n1 more thing\n`, { error: 'patch-malformed' }],
    // N3: a second marker after a hunk — main's result.
    [
      'N3 a duplicate no-newline marker',
      `${xA}\\ No newline at end of file\n\\ No newline at end of file\n`,
      { changes: [{ path: 'x.txt', action: 'write', content: 'A\nb\nc\nd' }] },
    ],
    // S2: a header-only diff followed by text names its own feature.
    [
      'S2 real format-patch of git mv',
      fp(
        'mv',
        'diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n',
      ),
      missing('rename'),
    ],
    [
      'real format-patch of a mode change',
      fp('mode', 'diff --git a/m.sh b/m.sh\nold mode 100644\nnew mode 100755\n'),
      missing('mode'),
    ],
    [
      'real format-patch of an empty file',
      fp('empty', 'diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\n'),
      missing('empty-file'),
    ],
    [
      'S2 a fenced rename followed by a sentence',
      '```diff\ndiff --git a/old.txt b/new.txt\nrename from old.txt\nrename to new.txt\n```\nThat renames it.\n',
      missing('rename'),
    ],
    // N2/N4: a prose line ends a git header; what it named is judged there.
    [
      'a prose line inside a git header ends it',
      `diff --git a/x.txt b/x.txt\n# note\n${xA}`,
      xEdit,
    ],
    [
      'a deleted-file header ended by a prose line',
      `diff --git a/x.txt b/x.txt\ndeleted file mode 100644\n# note\n${xA}`,
      missing('empty-file'),
    ],
  ])('%s', (_name, patch, expected) => {
    expect(outcome(planUnifiedPatch, patch)).toEqual(expected);
  });
});
