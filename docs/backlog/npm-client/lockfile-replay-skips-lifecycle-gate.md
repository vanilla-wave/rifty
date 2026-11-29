---
area: npm-client
status: draft
title: Lockfile replay skips the lifecycle gate; neither path admits by `os` (fsevents)
created: 2026-11-29
why: replay of a real npm 11 lock materializes darwin-only optional `fsevents@2.3.3` and its `install` script neither runs nor throws; lock-less resolve drops it only via the lifecycle throw on an optional edge; npm on linux omits it
sources: [tools/perf/child-fs/scenario-lock.json]
code: [packages/npm-client/src/installer-lockfile-replay.ts, packages/npm-client/src/installer-sources.ts, packages/npm-client/src/installer-walk.ts]
---

## Context

Observed 2026-11-29 (CI-main red fix). `install` (Memory VFS, `runtimeTier`
`coi`/`no-coi`/omitted) replaying `tools/perf/child-fs/scenario-lock.json`
(npm 11.13 lock; `node_modules/fsevents` `optional: true`, `os: ["darwin"]`,
no `cpu`, `hasInstallScript: true`) writes `node_modules/fsevents` 2.3.3. Its
manifest declares `install: node-gyp rebuild`.

- `npm ci` of the same lock on linux (Node 24.16): no `node_modules/fsevents`
  (fsevents is darwin-only; npm's skip reason not separately probed).
- rifty lock-less resolve of the same manifest: no `fsevents`, but not by `os`.
  `assertNativeSupported` (`installer-lockfile-replay.ts`) returns early without
  `cpu`, so an `os`-only constraint is admitted on both paths (ADR-0051: `os` is
  soft). The drop comes from `assertNoLifecycleScripts(…,
  REGISTRY_TARBALL_LIFECYCLE_SCRIPTS)` (`installer-sources.ts:511`,
  `NotImplementedError('npm-client.lifecycle.install')`) on an optional edge,
  caught and warned by the optional loop (`installer-walk.ts:535-543`). Run
  (`runtimeTier: 'coi'`) warns three times, e.g. `optional dependency
  fsevents@~2.3.3 of vite could not be installed: Not implemented:
  npm-client.lifecycle.install` (also via `rollup`, `@rollup/wasm-node`).
- Replay never reaches that lifecycle gate: fsevents is installed without the
  throw and without running the script.

The lock's other `hasInstallScript` entry, `esbuild` (`postinstall`), is
shadow-substituted, so its script is out of the question here. No user-visible
failure observed (Vite 7 build count and bytes unaffected).

Dedup: `postinstall-scripts` owns running lifecycle scripts and states registry
tarball hooks throw — this is the replay path not reaching that gate;
`lockfile-fast-path-failed-optionals` = failed optionals, not this gate; no ADR
§Declined row names either.

## Question

Should replay apply the same lifecycle gate as live resolve (loud
`NotImplementedError`, or skip-with-warning on an optional edge)? Separately:
should either path admit optionals by `os` as npm does, and against which
platform rifty reports? Owner: npm-client maintainer. Trigger: next
lockfile-replay parity pickup.
