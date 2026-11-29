---
area: npm-client
status: draft
title: Lockfile replay materializes an os-mismatched optional (fsevents) that npm skips
created: 2026-11-29
why: replay of a real npm 11 lock installs darwin-only optional `fsevents@2.3.3`; npm on linux and rifty's own lock-less resolve of the same manifest both omit it
sources: [tools/perf/child-fs/scenario-lock.json]
code: [packages/npm-client/src/installer-lockfile-replay.ts]
---

## Context

Observed 2026-11-29 (CI-main red fix). `install` (Memory VFS, all three
`runtimeTier` values) replaying `tools/perf/child-fs/scenario-lock.json`
(npm 11.13 lock, entry `node_modules/fsevents` `optional: true`, `os: ["darwin"]`)
writes `node_modules/fsevents` 2.3.3. `npm ci` of the same lock on linux
(Node 24.16) leaves no `node_modules/fsevents`; rifty's lock-less resolve of the
same manifest omits it too. ADR-0051 native gate treats `os`-only as soft
(`installer-lockfile-replay.ts` `assertNativeSupported`); no record found of
which `process.platform` replay should match. No user-visible failure observed
(Vite 7 build count and bytes unaffected).

Dedup: `lockfile-fast-path-failed-optionals` = failed optionals, not os skip; no
other npm-client item or ADR §Declined row names os-filtered optionals.

## Question

Should replay and resolve apply the same `os` admission for optional entries,
and against which platform rifty reports? Owner: npm-client maintainer.
Trigger: next lockfile-replay parity pickup.
