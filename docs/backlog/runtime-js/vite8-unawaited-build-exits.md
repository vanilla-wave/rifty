---
area: runtime-js
status: draft
title: Vite 8 unawaited build exits successfully without producing dist in a kernel Worker
created: 2026-12-12
why: A script starting a build and handling its result with .then can exit before the callback or any output file
sources: [ADR-0594, docs/public/compat/incompatible-packages.md, tests/integration/fixtures/twin-vite.mts]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/runtime-js/src/internal/pending-imports.ts, packages/runtime-js/src/module-loader/loader.ts]
---

## Context

Node 24.16.0 Linux x64, native Vite 8.4.2 on the starter in
`tests/integration/fixtures/twin-vite.mts`, with the project directory as cwd and root:

```js
import { build } from 'vite';
build({ root: process.cwd(), logLevel: 'silent' }).then(() => console.log('built'));
```

Node exits 0 with three files. Run `pnpm exec tsx tests/integration/fixtures/twin-vite.mts vite8-npm --unawaited` on the recorded npm
`--ignore-scripts --cpu=wasm32 --os=rifty` tree with
`@rolldown/binding-wasm32-wasi@1.4.0` and the preinstalled 1.33.0 CSS twin.
The unawaited row exits 0 with empty stdout, no redirects and no files.
The same input with top-level await writes all three files, matching Node's hashes.

`drainProgramEntry` samples refs from launch. Pending imports hold only on
shared or uncounted hosts. Which host operation keeps Node alive here and where
rifty loses it is open. ADR-0594 defines the drain contract.
