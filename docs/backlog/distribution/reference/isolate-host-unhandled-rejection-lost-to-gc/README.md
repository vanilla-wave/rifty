# Lost rejections: the probe and its baselines

`lost.mjs` (its header: how to run; about 30–60 s a mode). `rate.mjs`: the user rate of ordinary crashing programs, `exec` and
`runCode`, and the zlib scenario's `6-ws.js`, no forced GC (its header; the 2026-12-06 counts are in the item). A `dist` is `pnpm --filter @riftydev/isolate-guest build && pnpm --filter
@riftydev/isolate-host build` at the commit; to compare builds, copy each `packages/isolate-host/dist` to a directory of its own **inside**
`packages/isolate-host` (it resolves `isolated-vm` from there). Each count is exit 0 with an empty stderr where Node exits 1 with its report
(`rate.mjs ws`: where rifty exits 1 with its `zlib.createDeflateRaw` `NotImplementedError`; Node runs `6-ws.js` to exit 0).

2026-12-01, linux-x64 (WSL2, 20 CPUs), Node v24.16.0, isolated-vm 7.0.2, 5 concurrent `exec`s through the pool (the worker's
`--no-minor-gc-task` on), default `memoryLimitMb`. First run / rerun with the committed script (a library build of the same session ran
beside the rerun). No GC was traced.

| mode | main `0c56bb4d6` (guest 7 575 592 B: no core, no layer) | `2dffbe263` (core, no layer; 7 748 568 B) | core over the template layer (PR #516 on `004c01d4a`; 7 772 814 B) |
|---|---|---|---|
| `form`, 600 runs | 0 / 0 | 44 / 41 | 50 / 53 |
| of them `duplex-web-bridge`, 40 | 0 / 0 | 40 / 40 | 40 / 40 |
| `sweep`, 2010 runs | 5 / 7 | 8 / 5 | 14 / 12 |
| its places, KB | 1224–1272 / 1248–1296 | 156, 1452–1512 / 132–168, 1488–1500 | 132–156, 1476–1512 / 132–156, 1440–1488 |
| `ordinary`, 1344 runs | 0, 0 / 0 | - / 4 | 10, 9 / 9 |

The loss is on every build; its place moves with what the guest allocated before the program: with the core the first place is at 130–170 KB
of a program's own allocation, without it at 1.2 MB. Not measured: the template layer without the core; `runCode`; another concurrency, memory limit or
platform; a larger semi-space (the item has an older count).
