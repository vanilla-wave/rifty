# Reproductions for agent-apply-patch-grammar-hardening

Minimal cases from the review of PR #522 (rounds 1–4). Each: one file, one patch (JSON strings,
exact bytes), the result of main's engine (`packages/agent/src/fixtures/main-apply-patch-004c01d4a.ts`,
`planUnifiedPatch`), the expected result, and `git apply` 2.50 (no flags) in a scratch repo.
F = open findings of round 4; L = known limitations (ADR-0582 §3), identical on main. A guard is a
case where main is right and a hardening must keep it.
Slice 1 (PR #527, no hunk lost or misapplied, no miscounted edit dropped) decides L1–L8,
L18–L21 and F5 (L1/L2 rejected) and keeps the F2a, F2c, F3a–c guards
(`patch-no-lost-edit.test.ts`); the "main" lines below stay main's results.

### F1a — Out-of-order hunk after a hunk that adds a line

- File `o.txt`: `"c\nX\nY\nq\nr\nc\nX\nY\n"`
- Patch: `"--- a/o.txt\n+++ b/o.txt\n@@ -4,2 +4,3 @@\n-q\n+Q\n+Q2\n r\n@@ -1,3 +1,3 @@\n c\n-X\n+Z\n Y\n"`
- main: `o.txt = "c\nX\nY\nQ\nQ2\nr\nc\nZ\nY\n"`
- Expected: `o.txt = "c\nZ\nY\nQ\nQ2\nr\nc\nX\nY\n"`
- git: `o.txt = "c\nZ\nY\nQ\nQ2\nr\nc\nX\nY\n"`
- Open (F1). An order check using the accumulated offset misses it: the first hunk shifts the second's header line.

### F1b — Out-of-order hunk after a hunk that removes a line

- File `o.txt`: `"c\nX\nY\nq\nr\nc\nX\nY\n"`
- Patch: `"--- a/o.txt\n+++ b/o.txt\n@@ -4,2 +4,1 @@\n-q\n r\n@@ -1,3 +1,3 @@\n c\n-X\n+Z\n Y\n"`
- main: `o.txt = "c\nX\nY\nr\nc\nZ\nY\n"`
- Expected: `o.txt = "c\nZ\nY\nr\nc\nX\nY\n"`
- git: `o.txt = "c\nZ\nY\nr\nc\nX\nY\n"`
- Open (F1), with a removed line.

### F1c — Out-of-order hunk, no line-count change

- File `o.txt`: `"c\nX\nY\nq\nr\nc\nX\nY\n"`
- Patch: `"--- a/o.txt\n+++ b/o.txt\n@@ -4,2 +4,2 @@\n-q\n+Q\n r\n@@ -1,3 +1,3 @@\n c\n-X\n+Z\n Y\n"`
- main: `o.txt = "c\nX\nY\nQ\nr\nc\nZ\nY\n"`
- Expected: `o.txt = "c\nZ\nY\nQ\nr\nc\nX\nY\n"`
- git: `o.txt = "c\nZ\nY\nQ\nr\nc\nX\nY\n"`
- Main's bug; the branch's order rule (header line before the previous hunk's end) catches this one, not F1a/F1b.

### F1d — Top-of-file insertion after a later hunk

- File `i.txt`: `"import a\n\nfunction f() {\n  old\n}\n"`
- Patch: `"--- a/i.txt\n+++ b/i.txt\n@@ -4,1 +4,1 @@\n-  old\n+  new\n@@ -0,0 +1 @@\n+import b\n"`
- main: `i.txt = "import a\n\nfunction f() {\n  new\nimport b\n}\n"`
- Expected: `i.txt = "import b\nimport a\n\nfunction f() {\n  new\n}\n"`
- git: rejects: error: patch failed: i.txt:4
- Main clamps the insertion below the previous hunk — inside the function; the branch's order rule catches it.

### F1e — Stale header inside the previous hunk (an order rule must not reject: guard)

- File `b.txt`: `"}\na\n}\n"`
- Patch: `"--- a/b.txt\n+++ b/b.txt\n@@ -2 +2 @@\n-a\n+A\n@@ -1 +1 @@\n-}\n+};\n"`
- main: `b.txt = "}\nA\n};\n"`
- Expected: contradictory patch: main's result or a recorded reject
- git: rejects: error: patch failed: b.txt:2
- Guard for an order rule: main takes the one match after the previous hunk. Rejecting needs a recorded reason (compare with the previous hunk's start, not its end).

### F2a — Empty hunk inside an edit (guard: main is right)

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n@@ -3,0 +3,0 @@\n"`
- main: `x.txt = "A\nb\nc\n"`
- Expected: `x.txt = "A\nb\nc\n"`
- git: rejects: error: corrupt patch at line 7
- Guard (F2): main is right; reject an empty hunk only as a whole creation (L10).

### F2b — Old-side marker inside a hunk (guard: main is right)

- File `x.txt`: `"a\nb\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n\\ No newline at end of file\n+A\n b\n"`
- main: `x.txt = "A\nb\n"`
- Expected: `x.txt = "A\nb\n"`
- git: rejects: error: patch failed: x.txt:1
- Guard (F2): main is right; an old-side marker does not change the output.

### F2c — CRLF patch with a `-- ` signature on a CRLF file (guard: main is right)

- File `c.txt`: `"a\r\nb\r\n"`
- Patch: `"--- a/c.txt\r\n+++ b/c.txt\r\n@@ -1,2 +1,2 @@\r\n-a\r\n+A\r\n b\r\n-- \r\n2.50.0\r\n"`
- main: `c.txt = "A\r\nb\r\n"`
- Expected: `c.txt = "A\r\nb\r\n"`
- git: `c.txt = "A\r\nb\r\n"`
- Guard (F2): a `-- ` signature check must accept `\r`.

### F3a — Prose starting with `diff` before a fenced patch (guard: main is right)

- File `s.txt`: `"a\nb\na\n"`
- Patch: `"diff for the fix:\n```diff\n--- a/s.txt\n+++ b/s.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n a\n```\n"`
- main: `s.txt = "a\nB\na\n"`
- Expected: `s.txt = "a\nB\na\n"`
- git: `s.txt = "a\nB\na\n"`
- Guard (F3): a header zone opens only on `diff --git` (and real `diff -…` lines).

### F3b — Blank line after `diff --git` (guard: main is right)

- File `s.txt`: `"a\nb\na\n"`
- Patch: `"```diff\ndiff --git a/s.txt b/s.txt\n\n--- a/s.txt\n+++ b/s.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n a\n```\n"`
- main: `s.txt = "a\nB\na\n"`
- Expected: `s.txt = "a\nB\na\n"`
- git: `s.txt = "a\nB\na\n"`
- Guard (F3): blank lines and fences after `diff --git` are prose.

### F3c — Prose starting with `diff` after the patch (guard: main is right)

- File `s.txt`: `"a\nb\na\n"`
- Patch: `"--- a/s.txt\n+++ b/s.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n a\ndiff applies cleanly.\nDone.\n"`
- main: `s.txt = "a\nB\na\n"`
- Expected: `s.txt = "a\nB\na\n"`
- git: `s.txt = "a\nB\na\n"`
- Guard (F3).

### F5 — A `-- ` line after a hunk is a deletion its counts did not take

- File `m.txt`: `"a\n- \nb\n"`
- Patch: `"--- a/m.txt\n+++ b/m.txt\n@@ -1 +1 @@\n-a\n+A\n-- \n"`
- main: `m.txt = "A\n- \nb\n"`
- Expected: reject, nothing written
- git: rejects: error: patch failed: m.txt:1
- Open (F5): the deletion of `- ` is lost. A signature exception must not swallow it.

### L1 — Blank line between hunks drops the later hunk

- File `x.txt`: `"a\nb\nc\nd\ne\nf\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n\n@@ -5,2 +5,2 @@\n-e\n+E\n f\n"`
- main: `x.txt = "A\nb\nc\nd\ne\nf\n"`
- Expected: reject, nothing written (manager, slice 1 round 2: main dropped the hunk and nothing says which file it belongs to; was: both hunks applied)
- git: rejects: error: patch fragment without header at line 8: @@ -5,2 +5,2 @@
- Known limitation: the second hunk is dropped.

### L2 — Prose line between hunks drops the later hunk

- File `x.txt`: `"a\nb\nc\nd\ne\nf\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\nand then\n@@ -5,2 +5,2 @@\n-e\n+E\n f\n"`
- main: `x.txt = "A\nb\nc\nd\ne\nf\n"`
- Expected: reject, nothing written (manager, slice 1 round 2: main dropped the hunk and nothing says which file it belongs to; was: both hunks applied)
- git: rejects: error: patch fragment without header at line 8: @@ -5,2 +5,2 @@
- Known limitation: the second hunk is dropped.

### L3 — Header counts smaller than the body drop the rest

- File `x.txt`: `"a\nb\nc\nd\ne\nf\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -2,1 +2,1 @@\n b\n-c\n+C\n d\n"`
- main: `x.txt = "a\nb\nc\nd\ne\nf\n"`
- Expected: reject, nothing written
- git: rejects: error: corrupt patch at line 5
- Known limitation: `-c +C d` is dropped; the hunk is a no-op.

### L4 — Invalid `@@` line drops the hunk after it

- File `x.txt`: `"a\nb\nc\nd\ne\nf\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ invalid @@\n-e\n+E\n f\n"`
- main: `x.txt = "A\nb\nc\nd\ne\nf\n"`
- Expected: reject, nothing written
- git: `x.txt = "A\nb\nc\nd\ne\nf\n"`
- Known limitation; git drops the hunk too.

### L5 — A `diff` line between hunks drops the hunk after it

- File `x.txt`: `"a\nb\nc\nd\ne\nf\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\ndiff --git a/x.txt b/x.txt\n@@ -5,2 +5,2 @@\n-e\n+E\n f\n"`
- main: `x.txt = "A\nb\nc\nd\ne\nf\n"`
- Expected: reject, nothing written
- git: rejects: error: patch fragment without header at line 9: @@ -5,2 +5,2 @@
- Known limitation: the hunk after the `diff` line is dropped.

### L6 — Edit-like line in a git header is skipped

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"diff --git a/x.txt b/x.txt\n+LOST\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n"`
- main: `x.txt = "a\nB\nc\n"`
- Expected: reject, nothing written
- git: rejects: error: patch failed: x.txt:2
- Known limitation: `+LOST` is skipped.

### L7 — `deleted file mode` over a modification is ignored

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"diff --git a/x.txt b/x.txt\ndeleted file mode 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -2 +2 @@\n-b\n+B\n"`
- main: `x.txt = "a\nB\nc\n"`
- Expected: reject, nothing written
- git: rejects: error: git apply: bad git-diff - expected /dev/null on line 2
- Known limitation: the header is ignored.

### L8 — Pure rename is "no file diffs"

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"diff --git a/x.txt b/n.txt\nsimilarity index 100%\nrename from x.txt\nrename to n.txt\n"`
- main: rejects: apply_patch: no file diffs found — expected a standard unified diff
- Expected: `n.txt = "a\nb\nc\n"`, `x.txt` gone — or `NotImplementedError` (as a pure rename is not built)
- git: `n.txt = "a\nb\nc\n"`
- Known limitation: the rename is not done.

### L9 — Executable new file loses its bit

- File `x.txt`: `"a\n"`
- Patch: `"diff --git a/run.sh b/run.sh\nnew file mode 100755\n--- /dev/null\n+++ b/run.sh\n@@ -0,0 +1 @@\n+echo\n"`
- main: `run.sh = "echo\n"`
- Expected: `run.sh` executable — or `NotImplementedError`
- git: `run.sh = "echo\n" (executable); x.txt = "a\n"`
- Known limitation: the executable bit is dropped.

### L10 — Empty creation hunk writes "\n"

- File `x.txt`: `"a\n"`
- Patch: `"--- /dev/null\n+++ b/n.txt\n@@ -0,0 +0,0 @@\n"`
- main: `n.txt = "\n"`
- Expected: reject, nothing written
- git: rejects: error: corrupt patch at line 4
- Known limitation.

### L11 — New-side marker inside a hunk strips the final newline

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n\\ No newline at end of file\n b\n"`
- main: `x.txt = "A\nb\nc"`
- Expected: reject, nothing written
- git: `x.txt = "Ab\nc\n"`
- Known limitation: the untouched last line loses its newline.

### L12 — New-side marker on a hunk that does not end the file

- File `x.txt`: `"a\nb\nc\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+A\n\\ No newline at end of file\n"`
- main: `x.txt = "A\nb\nc"`
- Expected: reject, nothing written
- git: rejects: error: patch failed: x.txt:1
- Known limitation: the untouched last line loses its newline.

### L13 — Old-side marker not checked against the file

- File `y.txt`: `"p\nq\n"`
- Patch: `"--- a/y.txt\n+++ b/y.txt\n@@ -1,2 +1,2 @@\n p\n-q\n\\ No newline at end of file\n+Q\n"`
- main: `y.txt = "p\nQ\n"`
- Expected: reject, nothing written
- git: rejects: error: patch failed: y.txt:1
- Known limitation: the old side is not checked against the file.

### L14 — Any line starting with `\` is taken as a marker

- File `y.txt`: `"p\nq\n"`
- Patch: `"--- a/y.txt\n+++ b/y.txt\n@@ -1,2 +1,2 @@\n p\n-q\n+Q\n\\ not a marker\n"`
- main: `y.txt = "p\nQ"`
- Expected: reject, nothing written
- git: `y.txt = "p\nQ"`
- git does the same; decide whether rifty should be stricter.

### L15 — CRLF patch adds `\r` lines to an LF file

- File `x.txt`: `"a\nb\n"`
- Patch: `"--- a/x.txt\r\n+++ b/x.txt\r\n@@ -2,0 +3 @@\r\n+c\r\n"`
- main: `x.txt = "a\nb\nc\r\n"`
- Expected: git's result, or reject
- git: `x.txt = "a\nb\nc\r\n"`
- git does the same; decide whether rifty should be stricter.

### L16 — CRLF file, CRLF patch without its final line ending

- File `c.txt`: `"u\r\nv\r\n"`
- Patch: `"--- a/c.txt\r\n+++ b/c.txt\r\n@@ -2,0 +3 @@\r\n+w"`
- main: `c.txt = "u\r\nv\r\nw\n"`
- Expected: `c.txt = "u\r\nv\r\nw\r\n"`
- git: rejects: error: corrupt patch at line 4
- Known limitation: the last added line gets `\n` in a CRLF file.

### L17 — Pure insertion placed by its header number alone

- File `x.txt`: `"a\nb\nc\nd\n"`
- Patch: `"--- a/x.txt\n+++ b/x.txt\n@@ -1,0 +2 @@\n+NEW\n"`
- main: `x.txt = "a\nNEW\nb\nc\nd\n"`
- Expected: reject, or the header's place with a recorded reason
- git: rejects: error: patch failed: x.txt:1
- Known limitation: a context-free insertion is placed by its header alone (git anchors it at the start or end).

### L18 — Pure rename beside another file diff is lost

- Files: `x.txt` = `"a\nb\n"`, `y.txt` = `"p\n"`
- Patch: `"diff --git a/x.txt b/n.txt\nsimilarity index 100%\nrename from x.txt\nrename to n.txt\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n"`
- main: `y.txt = "P\n"`
- Expected: n.txt = "a\nb\n", x.txt gone, y.txt = "P\n" — or NotImplementedError
- git: `n.txt = "a\nb\n"; y.txt = "P\n"`
- Known limitation: the rename is lost; rejected ("no file diffs") only when alone.

### L19 — Empty new file beside another file diff is not created

- Files: `x.txt` = `"a\nb\n"`, `y.txt` = `"p\n"`
- Patch: `"diff --git a/e.txt b/e.txt\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n"`
- main: `y.txt = "P\n"`
- Expected: e.txt = "", y.txt = "P\n" — or NotImplementedError
- git: `e.txt = ""; x.txt = "a\nb\n"; y.txt = "P\n"`
- Known limitation: the file is not created; rejected only when alone.

### L20 — Mode change beside another file diff is lost

- Files: `x.txt` = `"a\nb\n"`, `y.txt` = `"p\n"`
- Patch: `"diff --git a/x.txt b/x.txt\nold mode 100644\nnew mode 100755\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n"`
- main: `y.txt = "P\n"`
- Expected: x.txt executable, y.txt = "P\n" — or NotImplementedError
- git: `x.txt = "a\nb\n" (executable); y.txt = "P\n"`
- Known limitation: the mode is lost; rejected only when alone.

### L21 — Pure copy beside another file diff is not done

- Files: `x.txt` = `"a\nb\n"`, `y.txt` = `"p\n"`
- Patch: `"diff --git a/x.txt b/n.txt\nsimilarity index 100%\ncopy from x.txt\ncopy to n.txt\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n"`
- main: `y.txt = "P\n"`
- Expected: n.txt = "a\nb\n", x.txt kept, y.txt = "P\n" — or NotImplementedError
- git: `n.txt = "a\nb\n"; x.txt = "a\nb\n"; y.txt = "P\n"`
- Known limitation: no copy is made; rejected only when alone.

### L22 — Copy lines separated from their diff by another file diff

- Files: `x.txt` = `"a\nb\n"`, `y.txt` = `"p\n"`
- Patch: `"copy from x.txt\ncopy to n.txt\ndiff --git a/y.txt b/y.txt\n--- a/y.txt\n+++ b/y.txt\n@@ -1 +1 @@\n-p\n+P\n--- a/x.txt\n+++ b/n.txt\n@@ -1,2 +1,2 @@\n-a\n+A\n b\n"`
- main: `y.txt = "P\n"; n.txt = "A\nb\n"; delete x.txt`
- Expected: reject (NotImplementedError), x.txt kept
- git: rejects: error: n.txt: No such file or directory
- Known limitation of the copy gate (it reads copy lines for the next file diff only): the later rename deletes the source, as on main.
