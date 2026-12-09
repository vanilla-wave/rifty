# ESM import-binding scope and write table

Library-free cases for two items: `runtime-js/esm-import-binding-scope` (S-a: a name shadowing an
import through each binding form) and `runtime-js/esm-import-binding-write-no-throw` (S-b: writes
to an import binding). `cases.mjs` holds the case bodies, `run.mjs` runs each as `node <id>.mjs`
and as `require('./<id>.mjs')` from `<id>.cjs`, in live Node and in one isolate-host sandbox
`exec`.

```sh
pnpm install && pnpm --filter @riftydev/isolate-host build
node docs/backlog/runtime-js/reference/esm-import-binding-scope/run.mjs <scratch dir> --json results.json
```

`results.json`: 2026-12-09, branch at 59468b802 (loader = `main` 417c711b6), linux-x64 (WSL2),
Node v24.16.0, one row per case and form. Verdicts: `= Node` (exit code and stdout equal), `loud`
(the guest exits non-zero, or a recorded step throws in the guest where Node's does not throw the
same), `silent` (any other difference). S-a: 48 cases — 23 `= Node`, 24 silent, 1 loud (one silent
row, `arguments`, belongs to `runtime-js/esm-module-code-sloppy-mode`: the class is 47 forms, 23
silent); S-b: 16 cases — 3 `= Node`, 12 silent, 1 loud. `.mjs` and `require(esm)` agree on every
case. A parse-error row is `= Node` by exit and stdout; its report differs
(`runtime-js/module-compile-error-node-syntax-error`).
