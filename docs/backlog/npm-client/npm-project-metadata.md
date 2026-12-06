---
area: npm-client
status: draft
title: Match native npm project initialization and descriptive lock metadata
created: 2026-09-30
why: existing npm glue invents metadata in an empty project and omits native descriptive lock fields
user_story: As a developer consuming npm project files, I want npm-compatible metadata, but rifty creates different defaults and lock descriptions.
sources: [docs/backlog/npm-client/reference/npm-project-metadata-output.json, docs/backlog/npm-client/reference/native-save-output.json, docs/backlog/npm-client/reference/native-empty-output.json]
code: [packages/npm-client/src/linker.ts, packages/workbench/src/glue/npm-shell-command.ts, packages/workbench/src/glue/npm-package-json.ts]
---

## Context

Observed while preparing kit I9, outside its opened-project dependency-change
scenario (Contract+RED records the boundary). Compat ❌:
`docs/public/compat/package-tooling.md` project metadata row.

Native Node24.16/npm11.17 versus real rifty Shell/MemoryVfs/installer, same genuine
ms tarballs/HTTP packuments: native root lock records name, package entry records
license; rifty omits them. Bare npm install in an empty directory creates a lock
and no manifest; rifty creates no lock. npm install ms in an empty directory
creates only dependencies in package.json; existing rifty glue adds default
name/version/private. I9's requested save ranges/sections are repaired separately.

Reproduce from repo root:
`node --import tsx docs/backlog/npm-client/reference/npm-project-metadata-probe.mts`;
`node docs/backlog/npm-client/reference/native-save-probe.mjs`;
`node docs/backlog/npm-client/reference/native-empty-probe.mjs`.
Outputs alongside scripts; no mocked installer or tarball.

Observed 2026-12-06 (ADR-0586 lock-lane conversion, not probed further):
seeding an npm 11.17-written, up-to-date `package-lock.json` for `kleur@4.1.5`
into a Workbench scratch (`tests/browser-unit/workbench-playground-companion.spec.ts:129`
variant) and running `npm install` rewrote the lock — root gained
`"version":"0.0.0"`, package entries lost `license`/`engines` — so the scratch
reported `dirty:true` and `/package-lock.json` in its SCM changes.
Probe 2026-12-06, npm 11.17.0 / Node v24.16.0: package.json
`{"name":"companion-probe","private":true,"dependencies":{"kleur":"4.1.5"}}`,
then `npm install --package-lock-only --ignore-scripts`, then sha256 of the lock,
then `npm install --no-audit --no-fund` (cold: "added 1 package"), then
`sha256sum -c` → OK, then a second `npm install` → OK. npm leaves the
up-to-date lock byte-identical; it keeps root without `version` and the
entry's `license`/`engines`. rifty rewrites the same lock, so a user with a
committed npm lock gets a dirty working tree after a no-op `npm install`: a
fidelity gap with a user-visible effect. That test stays unconverted (its
subject is the clean scratch) until this is decided.

Owner: npm-client/Workbench npm metadata owner. Trigger: exact npm project-file
conformance pickup. No carrier prescribed; determine baseline field provenance
and initialization semantics from the recorded native reference.

Dedup2026-09-30: area titles/code, goal maps, traps and declined index have no
same metadata/empty-project item. Boundary: owned projection, not transport;
no new coordination proposed. Factual capture; no premise direction or user fork.

Final check2026-09-30: independent PASS at e631e4444; native probes rerun, frozen rifty source/output verified; no findings.

## Hash-free metadata evidence

2026-10-13, ADR-0527: original ansi-regex3.0.0 served with no `dist.integrity`
or `dist.shasum`; explicit native npm11.17 installation writes no lock SRI,
rifty’s established installer computes/persists SHA-512 for cache replay.
Target/resolved/archive bytes and installed files match; no exact unsigned
fresh-lock claim. Carrier: `tests/integration/npm-alias.parity.test.ts`,
`npm-client/reference/pr341-npm-alias-source-authority-evidence.md`.
