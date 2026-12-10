---
area: runtime-js
status: draft
title: spawn('node', …) runs every Node option it is given and fails a missing script as Node does
created: 2026-08-28
why: a spawned Node option the launcher lacks (`--no-warnings`, `--inspect`, `-C` …) is `NotImplementedError('child_process.spawn.node-option')` where Node runs it; the same-realm fallback writes the internal `VfsError` stack for a missing script where Node prints `Cannot find module '<path>'`
user_story: As a dev whose script spawns `node <file>` that may be missing, I want Node's `Cannot find module` failure, but today the same-realm route leaks rifty's internal error class
sources: [docs/backlog/runtime-js/reference/no-coi-degradation-probes.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/child_process-exec.ts, packages/runtime-js/src/builtins/child_process.ts]
---

## Context

The leading-option half of this item (`spawn('node', ['-e', …])` and any
leading Node option taken as the entry) is delivered by PR #729: one argv
classifier (`runtime-js/src/node-cli-invocation.ts`) starts `-e`/`-p`/`-pe`/`--`/`-r`
as Node does; another option is `NotImplementedError('child_process.spawn.node-option')`.
Parity `child_process/spawn-node-flags`.

Left 1: an option the launcher lacks — Node 24.16.0 runs
`spawn('node', ['--no-warnings', 'c.cjs'])`; rifty throws
`NotImplementedError('child_process.spawn.node-option')` (loud; isolate-host
suites run without it, ADR-0580).

Left 2: the missing-script error shape on the same-realm route. Probe, 2026-12-09,
head d2b9c7119, vitest (same-realm `spawn('node', ['nope.js'])`):

```
rifty: exit 1, stderr "VfsError: ENOENT: <cwd>/nope.js\n    at MemoryBackend.readFile (…"
node 24.16.0: exit 1, stderr "…Error: Cannot find module '/tmp/nope.js'" (code MODULE_NOT_FOUND)
```

`execScript` (`child_process-exec.ts`) reads `args[0]` with `readFileBytesSync`
and its catch writes the raw stack, for any missing script.
