---
area: toolchain-build
status: draft
title: Claimed Node v24.16.0 → current 24.x — a CI run on 24.23.0 reds version guards, vendored-source drift and moved behaviour
created: 2026-12-08
why: rifty's claimed Node (parity oracle + vendored lib sources) is v24.16.0; a CI run on 24.23.0 reds ≈270 rows and cases in three kinds, and 24.16.0 carries the terminate-mid-CommonJS-parse abort fixed in 24.19.0 (#665)
sources: [ADR-0164, ADR-0345, ADR-0573, ADR-0574, ADR-0575, ADR-0577, ADR-0578, ADR-0579, ADR-0580, https://github.com/rifty-labs/rifty/pull/666, https://github.com/rifty-labs/rifty/issues/665, docs/backlog/toolchain-build/parity-native-cjs-lexer-crash.md, docs/backlog/runtime-js/process-versions-node-honesty.md, docs/backlog/toolchain-build/node-file-pinned-rows-unchecked-node-side.md, docs/backlog/runtime-js/reference/vitest-run-in-browser-evidence.md]
code: [.github/workflows/ci.yml:38, packages/runtime-js/src/builtins/machine-identity.ts:40]
---

## Context

The claimed Node is v24.16.0: every CI job and the parity oracle run it (`ci.yml:38`, "One Node
everywhere"; ADR-0164 fixes the major), and the guest ships its lib sources — legacy `url`/
`querystring` (ADR-0574), stream core and fs streams (ADR-0575), events (ADR-0580), encoding/
Blob/EventTarget (ADR-0577–0579), zlib via a wasm build of its `deps/zlib` (ADR-0573).

Probe PR #666 (run 47945209344, 2026-12-07, Node 24.23.0 in `ci.yml` only, closed unmerged;
browser lanes skip on a PR, not run):

| lane | red |
|---|---|
| build | `zlib-wasm --rebuild: needs Node v24.16.0 (wasm-opt's runtime)` |
| run 1 / run 2 | 67/6698, 8/7294 |
| parity | 34/450 cases |
| isolate-host 1 / 2 | 61/2690 (12 files), 97/7111 (17 files) |

Three kinds:

- Exact-version guards (an oracle asserts `process.version === 'v24.16.0'`), 147 rows + 6 whole files: run-in-node
  30, parity node-cli-eval 22, ci-change-scope 1, url-legacy-corpus 2, zlib matrix 1; isolate-host
  url-legacy 33, streams-scenario 25, wpt-dom 13, wpt-encoding 20, 6 whole files.
- Vendored-source drift (live 24.23 vs the v24.16.0 lib rifty ships): events (parity 10,
  node-events-rows 6), stream core (21 rows), zlib constants (4897 → 4880 keys), http export
  names (egress-modules 4).
- Behaviour that moved 24.16 → 24.23 (or drift of a vendored source: url is vendored too,
  ADR-0574): url `toASCII`/legacy hosts, `fs.openAsBlob` error code,
  Buffer legacy-constructor message, `readable-read-n`, next-tick-order, fs-streams lifecycle/
  midway, consumer-guards, zlib native seeded sequences.

Dependencies seen in the probe: while the guards stand they red first and hide the rest; the
drift rows clear only with re-vendored sources (url, events, stream, fs streams, zlib, encoding);
the moved-behaviour rows are oracle rows pinned to 24.16 output.

Not measured: browser lanes (their pinned node-file rows would not red on a Node change at all:
`node-file-pinned-rows-unchecked-node-side`); the split between behaviour that moved and vendored
drift (the third kind may partly be the second).

Why it matters: 24.14.0–24.18.x abort the process when a thread is ended mid-CommonJS-parse
(#665); rifty works around it for the parity kernel Worker and lists the remaining exposure in
`parity-native-cjs-lexer-crash` — that list closes only when the claimed Node is ≥ 24.19.0. The
claimed version is 7 minor releases behind the 24.23.0 the probe ran.

## Question

What should the guest's identity say while the claimed version is 24.16.0, and when it moves? Today
`process.version` is `'v24.0.0'`, `versions.node` `'24.0.0'`, `versions.v8` `'13.6.0'`
(`machine-identity.ts:40-41`, ADR-0345; compat `isolate-host.md` Identity row ⚠️), while the
oracle and the vendored sources are v24.16.0; a CLI banner shows it (`vitest/4.1.11 rifty-wasm
node-v24.0.0`, `runtime-js/reference/vitest-run-in-browser-evidence.md`), a fatal report's
trailer `Node.js v24.0.0`. The identity itself belongs to `runtime-js/process-versions-node-honesty`;
open here is only whether a claimed-version move carries it. No fix here.

## Challenge

challenge: 2026-12-08 — finding capture; no premise critic (README §Challenge)
