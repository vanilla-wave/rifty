---
area: toolchain-build
status: draft
title: A guest's `process.on('exit')` output reaches the parity transcript while an unref'd child still runs
created: 2026-12-09
why: "a parity row cannot observe the parent's `'exit'` event when an unref'd child outlives it: rifty's transcript ends without the listener's line, so such rows are written around it (PR #729 `child_process/sh-unref`)"
sources: [tools/node-parity-runner/cases/child_process/sh-unref.case.ts]
code: [tools/node-parity-runner/src/run-in-rifty.ts, packages/runtime-js/src/builtins/child_process-child.ts]
---

## Context

Found in PR #729 (2026-12-09) writing `child_process/sh-unref`. Case
(`kind: 'child-worker'`):

```js
process.on('exit', (code) => console.log('parent-exit', code));
const b = cp.spawn('node', ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'ignore' });
b.unref();
setTimeout(() => console.log('timer'), 1000);
```

Node 24.16.0: `timer\nparent-exit 0`. rifty (parity runner, head 385e362df):
`timer` — no `parent-exit` line. Same with `sh -c` as the child. Without an
unref'd live child the `'exit'` line prints (other process/ cases).

## Question

Does the rifty process skip its `'exit'` event when it ends with an unref'd
child alive (a runtime defect a Workbench user would see), or does only the
harness stop capturing before it (a harness defect)? Settle with a probe
outside the harness first.
