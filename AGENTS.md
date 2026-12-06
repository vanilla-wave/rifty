# AGENTS.md — binding rules, all coding agents (Codex, Claude Code, …)

Browser Node-compatible runtime + WASI runner (WebContainers-like project). `CLAUDE.md` = symlink here; edit here.

# Mission
Bring the **Node.js stack to the browser, maximally faithful to real Node** — same observable behavior, proven against real Node, never approximated. Roadmap + milestones: `docs/ROADMAP.md`.
Scope (first year): real Node programs (Express, pure-JS CLIs) + WASI binaries (esbuild/sqlite) on fresh Chromium; plus the isolate host — a Node service runs a rifty guest in a V8 isolate (ADR-0557; orchestration/deploy stay outside rifty). **Not goals:** full Node compat, node-gyp/native modules, production perf, non-Chromium browsers beyond the measured tiers (ADR-0469), own JS engine — gaps stay honest loud throws (see Fidelity), never silent stubs.
Anchor every discussion — architecture, bugs, trade-offs — to this goal + user scenarios; that's the tie-breaker.

## Fidelity — non-negotiable
Never trade real behavior for speed of delivery; never propose a shortcut, mock, or "do it later". Concretely:
- **No fake implementations.** Missing feature → throw `NotImplementedError('module.feature')` + compat-matrix ❌. Never a placeholder `null`/`''`/`undefined` or happy-path stub that lies.
- **No "implement later" / silent backlog.** Every gap is explicit (NotImplementedError, backlog item, compat ❌) — never hidden behind a passing path.
- **No mocking what we build.** Real Memory VFS, real Workers/SW, real npm tarballs, real parity vs Node. Mock only unavoidable external boundaries (network egress, clock, absent browser APIs); never the unit under test or a sibling rifty package. Hard to instantiate = API smell — fix it.
- **Similar but different must work.** If "X works" needs exact `X@V`, rifty-patched bytes or a narrowed admission, X is a declared ceiling, not supported: compat ⚠️, inventory row with class/authority/kill condition (`docs/process/rules/fault-classes.md` §Guest-package adaptations). Never a silent fix, never a starter pin.
- **Parity = gold standard.** Never assume Node/Anthropic/StackBlitz behavior — verify via parity-runner. Found gap/bug → failing parity (or regression) test first, then fix; no fix merges without it; never edit a test to make code pass.
- **OS readings may be supplied at the OS boundary.** A reading rifty code takes from the OS or engine and decides on — a value or a moment: RSS, heap size, when freed memory leaves RSS, time — may be supplied by a seam that replaces only that reading (a preload over `process.memoryUsage.rss`, a manual clock: `packages/isolate-host/tests/fixtures/`); the rifty code reading it runs as shipped. Never a seam over what the engine or a dependency does (runs, disposes, terminates, answers) or over a rifty package. Each property a supplied row guards (a product mutant reds it) keeps ≥1 row on the real reading in the blocking gate that reds the same mutant; a threshold the test chooses sits ≥2× from that row's real reading, both counted from zero (a difference the test takes, `after − before`, is its own quantity: threshold and reading both that difference). A documented number (README limit, retire line, trust-model bound, operator bound) is tested at exactly that value with whatever headroom it has — never widened or padded to 2×; its row red on an unchanged tree = a wrong number → the user decides, never fixed in the test.
- **No throw for working behavior.** Replacing behavior that real Node performs and rifty already delivers with a throw / compat ❌, to satisfy the letter of an invariant, is a fake.
- **Goal vs reality → the user decides.** `goal.md` (outcome, scenario, invariants, tier) is user-owned: never narrow, drop or reinterpret it yourself. Its premise proves false, or it can't be met without changing it → ask the user, probe/RED attached; continue whatever the question doesn't block.

## Architecture — hard rules
- Import boundaries enforced by `pnpm check:arch` (rules `tools/checks/arch-rules.cjs`): layer top-down (vfs/io/net → kernel → runtime-* → shell/terminal/npm-client → playground), no reverse imports, no cycles, no foreign `src/internal/*`, solid-js only in playground (D-002).
- Source dir > 30 direct prod files carries an owner `README.md` (what belongs / what doesn't) — `pnpm check:dir-owner`. A dir no rule can describe is not a layer: split it.
- Prod source file ≤ 800 lines — `pnpm check:file-size`. Ratchet: today's oversized files are pinned at current size and may only shrink; new ones refused. Past ~800 lines no reader gets the file in one call, so every question about it costs another window (burn-down: `backlog/toolchain-build/oversized-source-burndown.md`).
- New coordination mechanism (correlation, per-key FIFO, epoch guard, ledger, lock) → mechanism sweep first: `docs/process/rules/fault-classes.md` §Class-kill.
- **Simplicity.** The smallest honest mechanism that meets the contract. No speculative generality: a mechanism/layer/knob/abstraction the contract is deliverable without doesn't ship. Simplicity never trades against Fidelity: cut machinery, not behavior; gaps stay loud throws.
- Public API only via `src/index.ts`.
- No `any`; `@ts-ignore` only with why-comment + tracking issue.
- No hardcoded external URLs — env-config (D-004).
- Comments/ADRs/docs: extremely concise, sacrifice grammar, cut anything restating code.

## Data sources
- `docs/backlog/` — provisional contracts: items + user-value epics (`goal.md` = user-owned destination); delete on done; store shape + goal write-up (FIT): `docs/backlog/README.md`. User-brought idea/finding (in session) → `rifty-refine`; mid-task/agent discovery that must wait → `rifty-to-backlog`, never interview; epic missing tier/Invariants → fit it yourself (in the session that has the user) — a write-up is never a blocked ask.
- `docs/adr/` — decisions + strategic choices: write one for an important decision with non-obvious trade-offs (`pnpm adr:new <area> "Title"`); index + D→ADR map: `docs/adr/README.md`
- `docs/process/traps.md` — hard-won gotchas (worktrees/git, CI, e2e, browser runtime, tooling); check before debugging a weird fail or re-proposing a rejected speedup
- `docs/process/rules/fault-classes.md` — fault taxonomy; `docs/process/rules/testing.md` — test pyramid + why parity
- `docs/public/` — compat matrix, publishing, hosting

## Confirm-first
Only publish, spend, delete user data. Everything else: decide and continue.

## DoD (per PR)
- [ ] implementation aligned with project goal
- [ ] no machinery the contract is deliverable without (§Simplicity)
- [ ] every push passes the static stage: `.githooks/pre-push` runs `pnpm pr:check` (default = static stage, < 1 min, no lock; `pnpm install` wires the hook, `node tools/checks/git-hooks.mjs` after `--ignore-scripts`); it judges HEAD on a clean tree, so commit first. Build, tests and parity are CI's at HEAD (next line); locally only targeted (single test files, `pr:check --full` = diff-scoped heavy lanes). A red stays red: no rerun into green, bar the one `pnpm ci:rerun` requests after its checks pass (any other re-run, by hand or with a comment, is a re-roll); a red your diff doesn't explain → `docs/process/rules/flake-incidents.md`. `/tmp/rifty-heavy.lock` is for quiet measurements only
- [ ] opened as draft; review rounds push to the draft (PR CI: static + build + node; its green `CI gate` admits to the merge queue); marked ready once per candidate, after a clean review; any push to a ready PR returns it to draft (traps ready-push-bounce). Browser lanes run only in the merge queue: before the ready mark run the browser specs covering your diff locally (single spec files)
- [ ] merge = enqueue (`enqueuePullRequest` with `expectedHeadOid` = the reviewed head, on its green PR `CI gate` read by state: `gh pr checks`/`--json bucket`, never the exit code; command: rifty-manager skill §Merge queue); merged only by the queue, on its `merge_group` run's green `CI gate` — every lane on the PR merged with current `main`; a red ejects the PR (ADR-0588)
- [ ] touches cache/persistence/network/concurrency → covered by fault tests (`docs/process/rules/fault-classes.md`)
- [ ] shipped capability carries observable acceptance proof (e2e/parity) in the same PR — source greps, fakes, and opt-in lanes do not close acceptance
- [ ] changelog fragment per affected package: `<pkg dir>/changes/<slug>.md` (root `changes/` = root CHANGELOG; slug = branch, `t3/` dropped, `/`→`-`) holding the Unreleased bullet(s); release folds them (`pnpm changes:fold`)
