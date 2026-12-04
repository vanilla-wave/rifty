---
area: toolchain-build
status: draft
title: Two `build:playground` runs of one tree can differ in one chunk and the hashed names that follow
created: 2026-12-01
why: "A byte comparison of `apps/playground/dist` between two trees (the 0 B check of unwired units) can fail with no difference in sources: the same tree's own two builds differed in `workbench-owner-bootstrap-*.js`"
sources: ["PR #471 0 B checks of 2026-11-30 and 2026-12-01 (measurements in Context)", docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md]
code: [apps/playground/vite.config.ts, tools/checks/pr-check.mjs]
---

## Context

Measured 2026-11-30, WSL2 (Linux 6.18, 20 cpus), Node v24.16.0, pnpm 11.5.2. Two clean detached
worktrees at equal-length paths, `zb/hd` = `57629b476` (PR #471's head) and `zb/mn` = `56370d4d1` (its
merge base with main); `git diff 56370d4d1 57629b476 -- packages apps services tools/shadow-registry`
without `streams/node`, tests and changelogs is empty. In each, under `flock /tmp/rifty-heavy.lock`:

```
pnpm install --frozen-lockfile
pnpm build:libs
pnpm build:playground
```

- `build:libs`: 528 files of `packages/*/dist`, `tools/shadow-registry/dist`, `services/eddy/dist`,
  sha256-equal between the trees.
- `build:playground`, first run of each: 246 files in both, 47 of them different (sha256), but, with the hashes
  (`-[A-Za-z0-9_-]{8}.`) normalised, only one by content: `assets/workbench-owner-bootstrap-*.js`
  (1 238 677 B in `hd`, 1 238 622 B in `mn`) and its `.map` (the `mappings` only: the same 411 `sources`,
  `sourcesContent` equal for every source); the rest differ by the hashed names that follow
  (`AiChatPanel-*`, `EditorHost-*`, `cssMode-*`, `execsync-harness-*`, `.map`s).
- A second `build:playground` in the same worktrees, right after (the first outputs kept aside):
  `hd` second = `hd` first; `mn` second ≠ `mn` first; `hd` second = `mn` second (all 246 files).
  (sha256 listings of all four runs compared.) So `mn`'s first run is the outlier, with the tree's
  own sources and lockfile unchanged.

The chunk's first differing text (identifiers renamed by the minifier otherwise):

```
hd (and both second runs): Hg=Function.prototype.call,Jp,kE;function Vg(){return kE||(kE=1,Jp=Function.prototype.apply),Jp}var Jz=…
mn first run:              Wg=Function.prototype.call,Hg=Function.prototype.apply,Vz=typeof Reflect<"u"&&Reflect&&Reflect.apply,…
```

The `call-bind-apply-helpers` CommonJS module (`module.exports = Function.prototype.apply`) is a lazy
`commonjs` wrapper in one output and an inlined const in the other.

Observed, not an explanation: `package.json` and the lockfile differ between the trees only in
scripts (`git diff`); `node_modules/.pnpm/function-bind@1.1.2` was present in both worktrees and no
root `node_modules/acorn` in either; product sources and `THIRD_PARTY_NOTICES.md` (3 files) equal. The earlier same-shaped case, a root `acorn` devDependency changing
`function-bind`'s lazy init (PR #471, 2026-11-26), was a dependency difference and not this.

Second measurement, 2026-12-01 (PR #471's swap; HEAD `7fdfdd5e7`, base `f8284a3ec`; same commands, two
`build:playground` runs in each worktree, one after the other): in both trees the first and the
second output differ in the same one chunk (`workbench-owner-bootstrap-*.js`, hashes normalised), and
HEAD's first = the base's first, HEAD's second = the base's second (all 246 files by sha256). So here
the output followed the order of the build in its worktree, not the tree (on 2026-11-30 only one of the
four runs was the odd one). A comparison that is immune: build each tree twice and compare the sets
of outputs, or the normalised chunk with its source map's `sources`/`sourcesContent`.

Third measurement, 2026-12-01 (HEAD `8846056be`, base `0c56bb4d6`; same commands): HEAD's two outputs
and the base's second are the same 246 files; the base's first is the other variant (the chunk 55 B
shorter). So the order does not decide it either, and the sets of two builds need not be equal: what
compares is that every output of one tree is an output the other gives.

Not established: the cause (module resolution or chunking order under load is a guess, not probed).
Other machines and CI: not measured. `build:libs` outputs: no such difference seen.

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
