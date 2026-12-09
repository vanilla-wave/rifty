---
area: runtime-js
status: draft
title: A stack frame on the line of a top-level await, of its operand's end or of a for await's close reports a column further right, by the site marker's text before it
created: 2026-12-09
why: ADR-0594 records the site an ES module suspends at by rewriting each top-level await's operand in place; a frame after an insertion on the await's line, the operand's end line or a `for await`'s closing line reports a column the marker text moved, where `main` and Node report the source's
sources: [docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md, docs/backlog/runtime-js/esm-stack-positions.md]
code: [packages/runtime-js/src/module-loader/esm-tla-sites.ts]
---

## Context

`await X` becomes `await __tla(i,(X))` on the same line (a `for await`: `{__tla(i);` before the
statement, `}` after; a body with an await inside: `{try{` … `}finally{__tla(i)}}`). No line moves.
On a line holding an insertion, every token after it moves right by the inserted text: a frame at
the operand's call (`await foo()` where `foo` throws or builds an `Error`) reports `9 + digits`
columns further right per marker before it (`__tla(0,(`), `2` more past each closing `))`. The
closers land where the operand ends and where a `for await` closes, so three lines shift: the
await's, its operand's end line (a multi-line operand: +2 after `)`), a `for await`'s closing line
(+1, +19 with an await in its body; verification pass 2, Opus, isolate = COI). Every other line and
every line number is `main`'s.

Hosts: isolate guest, COI Workbench, no-COI child, parity runner. The no-COI toolchain realm marks
no site (ADR-0594 §7). Rows: browser `node-file-parity` `tla-frame-await-line`,
`tla-frame-operand-end`, `tla-frame-operand-end-error`, `tla-frame-for-await-close`,
`tla-frame-for-await-body-await-close` (pinned, the moved column), `tla-frame-next-line` (the
neighbouring line, `main`'s); unit
`entry-unsettled-await.fault.test.ts` (column delta = the marker text; next line = no await).

Review round 3 (2026-12-09) measured the earlier form (a newline after each insertion, columns
kept): +2 lines per await site against `main`. The user chose the column (manager decision, PR
#735): a frame on any other line stays `main`'s; verification pass 2 found the closers' lines and
the declaration was widened to them (manager decision, option 1).

## Kill condition

A record of the site an evaluation suspends at that needs no source rewrite (an engine report like
V8's `GetStalledTopLevelAwaitMessages`, or a stack remap that also maps columns back). RED first:
the pinned `tla-frame-*` rows against live Node.
