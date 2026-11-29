---
area: npm-client
status: draft
title: Lockfile replay skips the os and lifecycle gates live resolve applies (fsevents)
created: 2026-11-29
why: replay of a real npm 11 lock materializes darwin-only optional `fsevents@2.3.3` and its `install` script neither runs nor throws; npm on linux and rifty's own lock-less resolve both omit it
sources: [tools/perf/child-fs/scenario-lock.json]
code: [packages/npm-client/src/installer-lockfile-replay.ts, packages/npm-client/src/installer-sources.ts]
---

## Context

Observed 2026-11-29 (CI-main red fix). `install` (Memory VFS, `runtimeTier`
`coi`/`no-coi`/omitted) replaying `tools/perf/child-fs/scenario-lock.json`
(npm 11.13 lock; `node_modules/fsevents` `optional: true`, `os: ["darwin"]`,
`hasInstallScript: true`) writes `node_modules/fsevents` 2.3.3. Its manifest
declares `install: node-gyp rebuild`.

- `npm ci` of the same lock on linux (Node 24.16): no `node_modules/fsevents`.
- rifty lock-less resolve of the same manifest: no `fsevents` either.
- Live resolve gates every registry tarball through
  `assertNoLifecycleScripts(…, REGISTRY_TARBALL_LIFECYCLE_SCRIPTS)`
  (`installer-sources.ts:511`, `NotImplementedError('npm-client.lifecycle.install')`);
  the replay path installed fsevents without that throw and without running the
  script.
- ADR-0051 native gate treats `os`-only as soft (`assertNativeSupported`); no
  record of which `process.platform` replay should match.

The lock's other `hasInstallScript` entry, `esbuild` (`postinstall`), is
shadow-substituted, so its script is out of the question here. No user-visible
failure observed (Vite 7 build count and bytes unaffected).

Dedup: `postinstall-scripts` owns running lifecycle scripts and states registry
tarball hooks throw — this is the replay path not reaching that gate;
`lockfile-fast-path-failed-optionals` = failed optionals, not os skip; no ADR
§Declined row names either.

## Question

Should replay apply the same `os` admission and lifecycle gate as live resolve
(skip vs loud `NotImplementedError`), and against which platform rifty reports?
Owner: npm-client maintainer. Trigger: next lockfile-replay parity pickup.
