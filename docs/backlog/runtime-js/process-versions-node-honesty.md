---
area: runtime-js
status: draft
title: Reconcile process.versions.node='24.0.0' impersonation with ADR-0026 honesty
created: 2026-06-08
why: platform/arch are honest ('rifty'/'wasm32', ADR-0026 / ADR-0601) but version/versions.node lie; the inconsistency has no ADR carve-out
user_story: As a developer running a package that gates Node code paths on `process.versions.node`, I want that gate to stay enabled, but the honesty principle means it could be dropped to `versions.rifty`-only — then the package silently takes its "no Node" branch
sources: [ADR-0026, ADR-0164, ADR-0345, audit P1-4, npm-client/reference/sass-1.100-node-selector-probe]
code: [packages/runtime-js/src/builtins/process-identity.ts:11]
---
## Context
`RiftyProcess` reports honest `platform='rifty'`/`arch='wasm32'` (ADR-0026, `arch` amended by ADR-0601) but `version='v24.0.0'` + `versions={node:'24.0.0',v8:'13.6.0',rifty:'0.0.0'}` (tracks the Node 24 target). Exact `sass@1.100.0` is concrete load-bearing evidence: its preamble selects the Node path by the own-key presence of `process.versions.node`, before its separate `process.release.name` path-API gate (ADR-0345). Dropping the key makes Sass take its browser path. The wider impersonation choice still has no ADR-0026 carve-out. `TODO(backlog: runtime-js/process-versions-node-honesty)` remains beside the identity constant. The fatal report's trailer prints this
`process.version` (ADR-0571 P2). Owner: runtime-js (process identity).
Trigger: a package that mis-routes on `versions.node`, or the next ADR-0026
amendment.
2026-11-26 (stream core 8a differential, PR #471, `p4-binding-paths`): `process.argv0` `'rifty'`
reaches a warning's hint — `(Use \`rifty --trace-deprecation ...\` …)`, Node `node`. Pinned there.

## Options / Next
Chosen (provisional): A — keep impersonation; write an ADR-0026 amendment carving out `versions.node` rather than silent code drift. Alts: B honest-everywhere (`versions.rifty` only, drop `versions.node`) — doubles per-pkg shim cost beyond the ~10-pkg budget, pkgs silently take "no Node" branch; C keep + warn on direct `process.version` read — noisy, cries wolf. Promote A via ADR amendment to clear the marker.
## Reversibility
Reversible value change (2 lines, 1 file) — but the honest carve-out belongs in an ADR amendment, so resolution needs a ratified ADR (not a code edit alone). No new dep, no cross-package API change.

Observed 2026-11-29 (PR #482 review round 1, nit 13): the isolate's fatal report ends `Node.js v24.0.0`
(Node v24.16.0: `Node.js v24.16.0`). Not a separate defect: Node prints `Node.js ${process.version}`,
and rifty's `process.version` is `v24.0.0` (ADR-0345); while the parity target is v24.16.0
(ADR-0164) every report trailer differs from the oracle by this identity — a byte-for-byte fatal
comparison must mask it or this item must settle the identity.

2026-12-08 (#665, `toolchain-build/claimed-node-version-move`): the claimed Node may move past
v24.16.0 (probe #666 on 24.23.0); whether `version`/`versions.node`/`versions.v8` follow it is
recorded there as an open question for this item to settle.
