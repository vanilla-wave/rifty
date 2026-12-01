---
area: distribution
status: draft
title: A sandbox host write costs one encoding of the whole state, not of the bytes it writes
created: 2026-11-23
why: Every writing host op measures the state cap by encoding the whole state (ADR-0568 §6), so a 1-byte `writeFile` near the cap costs as much as a run's state intake.
sources: [ADR-0568, packages/isolate-host/README.md, PR-419-external-review]
code: [packages/isolate-host/src/sandbox.ts]
---

## Context

Measured 2026-11-23 (M3 Pro, load ~10, README §Sandbox): one `writeFile` on a
16 MB state 19 ms, on 56 MB 69 ms, on the densest state the default cap admits
114 ms; 100 one-byte writes near the cap ~6.6 s. The worst host op and the worst
intake are of one order (the goal's bound), but the cost follows the state, not
the op. An incremental budget (the codec's per-entry cost kept per sandbox and
adjusted per write) would make it O(write); it needs the codec to expose its
budget as a function, not only a refusal.

Owner: distribution (isolate host). Trigger: the template goal putting a large layer in the state, or a consumer's host writes dominating a run.

2026-11-25 — the first trigger fires: the template goal's simple form puts the template's
`node_modules` (~88 MB) into the state, so every host write encodes it; the user accepted that price
for the start («начать с самого простого», ADR-0568 Corrections 2026-11-25), measured in the isolate-host README
§Sandbox template table. Kept deferred with `distribution/isolate-host-sandbox-template-layer`, which absorbs it.

2026-12-01 — the layer (ADR-0572) takes the template out of this: a host op over a template counts its state's entries, never encodes it (`writeFile` 10 KiB 0.15 ms, 168 before). Left: a sandbox without a template still encodes the whole state per write; over one, the cost follows touched and marked entries (`isolate-host-template-layer-touched-entries`).

## Challenge

challenge: 2026-11-23 — none yet (factual capture, live-sandbox goal, ADR-0568)
