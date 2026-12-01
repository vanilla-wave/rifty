# events-node-source — baseline probe

`surface-probe.cjs`: `node:events` surface rows, one line each.

- `surface-node-v24.16.0.txt` — `node surface-probe.cjs`, Node v24.16.0, linux-x64, 2026-11-29.
- `surface-rifty-main-7dca73539.txt` — the same program as a scratch parity case (`pnpm test:parity`,
  rifty in-process on main `7dca73539`), the two `captureRejections` lines removed: on rifty the
  async listener's rejection escapes as an unhandled rejection and ends the runner.
All cost files (PR #482 review round 1, final head): base = `main` `cd1bda7bc` (#472 and #491 merged,
the hand-written emitter), change = this branch at `f0d97ba8b` (Node's `events` over Node's own
`primordials.js`); Node v24.16.0, Linux, each step under the shared heavy-run lock (the machine's
load stays 26–30 from other sessions: timings are noisier than at load ≈ 5).
- `emit-bench.mts` → `emit-bench-2026-11-29.txt`: per round, in order: base, change, Node's native
  `events`.
- `warm-runcode-2026-11-29.txt`: `docs/backlog/distribution/reference/isolate-guest-load-cost/warm.mts`
  (ABA/BAB triples, n = 300 per side, bootstrap 95 % of the median Δ) over base and change
  `packages/isolate-host/dist`; `guest-bytes-2026-11-29.txt`: `guest.js` raw and `gzip -9` bytes,
  base then change; `run-floor-2026-11-29.txt`: `runCode('1')` exits 0 at `memoryLimitMb` N, 5 runs
  each; `client-bundles-{base,change}.txt`: `pnpm test:client-bundles` (min/gzip bytes vs budget).
