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

`results.json`: 2026-12-09, `main` 417c711b6, linux-x64 (WSL2), Node v24.16.0, one row per case and
form. Verdicts: `= Node` (exit code and stdout equal), `loud` (the guest exits non-zero, or a
recorded step throws in the guest where Node's does not throw the same), `silent` (any other
difference). S-a: 46 cases — 22 `= Node`, 23 silent, 1 loud; S-b: 15 cases — 2 `= Node`, 12
silent, 1 loud. `.mjs` and `require(esm)` agree on every case.
