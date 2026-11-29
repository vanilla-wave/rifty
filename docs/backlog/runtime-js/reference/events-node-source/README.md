# events-node-source — baseline probe

`surface-probe.cjs`: `node:events` surface rows, one line each.

- `surface-node-v24.16.0.txt` — `node surface-probe.cjs`, Node v24.16.0, linux-x64, 2026-11-29.
- `surface-rifty-main-7dca73539.txt` — the same program as a scratch parity case (`pnpm test:parity`,
  rifty in-process on main `7dca73539`), the two `captureRejections` lines removed: on rifty the
  async listener's rejection escapes as an unhandled rejection and ends the runner.
- `emit-bench.mts` → `emit-bench-2026-11-29.txt`: per round, in order: base (PR #472 head `6fc9ea3be`,
  the hand-written emitter), change (this branch, Node's file), Node's native `events`; under the
  shared heavy-run lock (load ≈ 3.5).
- `warm-runcode-2026-11-29.txt`: `docs/backlog/distribution/reference/isolate-guest-load-cost/warm.mts`
  (ABA/BAB triples, n = 300 per side, bootstrap 95 % of the median Δ) over base and change
  `packages/isolate-host/dist`, under the lock; `guest-bytes-2026-11-29.txt`: `guest.js` raw and
  `gzip -9` bytes, base then change.
