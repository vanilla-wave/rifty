---
area: npm-client
status: draft
title: A one-string os/cpu breaks lock replay and slips the native gate
created: 2026-12-06
why: npm accepts a manifest's `os`/`cpu` as one string and writes it into the lock as is; rifty writes the same lock, then refuses it on replay (EBROKENLOCK) and reads a string `cpu` as no constraint on a live install
user_story: As a developer whose dependency declares `"os": "linux"` (one string), I want a second `npm install` in rifty to replay the lock it just wrote, but today it fails EBROKENLOCK "malformed os" and tells me to delete the lockfile
sources: [PR #589 review 2026-12-06, ADR-0051]
code: [packages/npm-client/src/installer-sources.ts, packages/npm-client/src/installer-lockfile-replay.ts, packages/npm-client/src/native-gate.ts]
---

## Context

Finding (observed 2026-12-06, origin/main 1e506285c).

Oracle (Node v24.16.0, npm 11.13.0): a package whose `package.json` has
`"os": "linux", "cpu": "x64"` installed from its packed tarball
(`npm install ../pkg/strplat-1.0.0.tgz`) gets lock entry
`{"version":"1.0.0",…,"cpu":"x64","os":"linux"}` — strings kept; `npm ci` from
that lock installs it. npm-install-checks `checkList` (bundled with that npm):
`if (typeof list === 'string') list = [list]`.

rifty, `install()` with a fake registry serving that manifest (temporary
vitest probe modelled on `installer-lockfile.test.ts`, not committed):

| manifest | live install | lock entry rifty writes | replay of that lock |
|---|---|---|---|
| `os: "linux"` | ok | `"os":"linux"` | `EBROKENLOCK … has malformed os. Delete the lockfile and re-install.` |
| `os: "linux"`, `cpu: "x64"` | ok | `"cpu":"x64","os":"linux"` | `EBROKENLOCK … has malformed cpu …` |
| control `os: ["linux"]` | ok | `"os":["linux"]` | ok |

Mechanism: the writer copies `manifest.cpu`/`manifest.os` as is
(`installer-sources.ts` lock-entry build); replay reads them through
`lockfileStringArray`, which takes only an array of strings.

Second symptom, same mechanism: `nativeSupported` (`native-gate.ts`) returns
true when `cpu` is not an array, so a native that declares `cpu: "x64"` passes
the ADR-0051 gate on a live install with no `ENATIVEUNSUPPORTED` (row 2 above:
live install ok). Its replay then fails as "malformed", not as native.

Not measured: how many published packages declare `os`/`cpu` as one string.

## Question

Expected per the oracle: a one-string `os`/`cpu` reads as a one-element list on
every rifty path (lock replay, native gate, lock writer). Open for the owner:
does the writer keep the string as npm does (lock bytes equal to npm's for the
same manifest), or normalize it to an array?
