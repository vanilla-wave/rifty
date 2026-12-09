---
area: runtime-js
status: draft
title: The unsettled top-level await warning for a `for await` closed early names the loop target, where Node names the `for` or the closing statement
created: 2026-12-09
why: a stalled `for await` close (`return()` never settles) ends 13 as Node, but the warning's line and caret differ, so the report points at the wrong statement
sources: [docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md]
code: [packages/runtime-js/src/module-loader/esm-tla-sites.ts]
---

## Context

Found while building ADR-0594's marker (branch `t3/esm-unsettled-tla-exit`; parent item
`runtime-js/esm-unsettled-top-level-await`). An iterator whose `return()` never settles, closed from
the loop body at the top level of `main.mjs`:

```js
const it = { [Symbol.asyncIterator]() { return { next: async () => ({ done: false, value: 1 }), return: () => new Promise(() => {}) }; } };
for await (const x of it) {
  <close>
}
```

Node v24.16.0 (`node main.mjs`, 2026-12-09; the cross-check of this draft reproduced and widened it):

| `<close>` | Node: line, caret |
|---|---|
| `if (x) break;` | 2, the `for` |
| `if (x) throw new Error("t");` | 2, the `for` |
| a throw from a function called in the body | 2, the `for` |
| `break;` directly in the body block | 3, the `break` |
| `throw new Error("t");` directly in the body block | 3, the `throw` |

rifty (`importNodeMain` + `endUnsettledEntry`, a scratch vitest file, same day), the `if (x) break;` and
direct-`throw` forms: line 2, caret under the loop target `x` (column 17). Status 13 both sides.

The marker records the last `__tla` site the evaluation passed; the close is V8's own await inside
`AsyncIteratorClose`, which the rewrite does not see. Report text only: status and stdout equal.

Same family (PR #735 review round 1): the loop's site is recorded before the statement, so an
`await` inside its iterable (`for await (const x of await f())`) records after it, and a first
`next()` that never settles is reported at that inner `await` (Node: the loop target).
Compat: modules.md "Top-level await that never settles" names it (this PR's compat commit).

Dedup: no backlog item names `for await` reporting (grep `for await`, `unsettled` over `docs/backlog`);
ADR §Declined concepts: none.

## Next

Owner runtime-js (ESM loader). RED first: the rows above against live Node in
`esm-unsettled-report.test.ts`; probe first: a labeled `break`/`continue` to an outer loop.
