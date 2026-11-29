---
area: npm-client
status: draft
title: Ordinary compatible root reuse versus newer nested dependency
created: 2026-10-13
why: a newer nested icon version changed the frozen build workload although the explicitly pinned root version satisfies the transitive request
sources: [docs/backlog/distribution/reference/pr-341-ci-harness-repair-proof.json.gz]
code: [packages/npm-client/src/installer.ts, packages/npm-client/src/linker.ts]
---

## Context

PR341 actual child-fs program:root @gravity-ui/icons2.22.0,uikit7.48.1,
Vite7.3.6. Fresh Node24.16/npm11 install reuses rooticons2.22.0; current
COI/no-COI install instead retains root2.22.0 plus uikit-nested2.22.1.
Both Rifty installed-version maps match; their build outputs are byteequal,
but both transform2980 modules instead of earlier2180. Fresh native build
transforms2195. Actual locks/commands/output retained in the source artifact.
An ordinary visible npm override forces rootversion throughout this test's
workload; bothRifty return2180 and retain all original byte-parity assertions.
This fixes the test input; general resolver placement is not repaired.

Second case, opposite direction (2026-11-29, CI-main red fix). Same scenario,
lock-less, live registry: `@uiw/*` (via uikit) request `@babel/runtime >=7.19.0`;
`@hello-pangea/dnd`, `rc-slider`, `rc-util`, `react-transition-group`,
`react-window`, `dom-helpers` request `^7.x`. npm 11.13/Node 24.16: root
`@babel/runtime@8.1.4` + five nested `7.29.16`. rifty npm-client (`install`,
Memory VFS, `runtimeTier: 'coi'`): one root `7.29.16`, no nested copy. Real Vite
7.3.6 under Node: npm tree 2195/2192 modules (`@babel/runtime` 7.29.15/7.29.16),
same tree flattened to rifty's shape 2180/2178 = rifty's own builds. rifty Vite is
exact on its tree; only placement differs. Legit dedupe or divergence: undecided.
Scenario now replays a committed npm lock (rifty reproduces npm's tree there), so
no test observes this; repro = lock-less `npm install` of
`tools/perf/child-fs/scenario.mjs` files minus `/package-lock.json`.

Dedup:existing npm-11-peer-placement-authority owns four peer graphs; this
observed ordinary compatible-root case has no peer premise. No same draft or
declined concept found in npm-client backlog/ADR index. Not an obligation of
the completed evaluation goal or CI harness repair.

## Question

What npm11 traversal/placement authority should ordinary compatible-root reuse
follow, including nested resolution and lock replay? The actual observed case
is evidence; no generalized algorithm or coordination mechanism prescribed.
Owner:npm-client maintainer. Trigger:next ordinary-placement parity pickup or
before claiming identical native/Rifty installed graphs for these inputs.
