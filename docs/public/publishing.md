# Publishing rifty packages

How `@riftydev/*` packages are built and released to npm. Rationale: **ADR-0070** (build + dual exports), **ADR-0071** (umbrella `@riftydev/sdk`).

## Model: dev-src / publish-dist

Each publishable package exposes two views of its entry points:

- **In-repo** (`main`/`module`/`types`/`exports`) → `./src/*.ts`. Vite, Vitest, and workspace consumers import raw TypeScript — no build, HMR works.
- **Published** (`publishConfig.{main,module,types,exports}`) → `./dist/*`. pnpm applies `publishConfig` overrides **only to the published manifest**, so the tarball points at built `dist/` (ESM `.js` + bundled `.d.ts`).

Build is `tsup` (`pnpm build:libs`). First-party `@riftydev/*` and external deps stay external (not re-bundled), so installing several `@riftydev/*` packages at the same version shares one copy of kernel/vfs singletons.

## Publishable set (19 packages; a tag ships 17)

- `packages/*` (17, including **`@riftydev/agent`** and the umbrella front door **`@riftydev/sdk`** — ADR-0436/0071); a tag ships 15 of them, not the two isolate packages (below)
- `@riftydev/shadow-registry` (in `tools/`, a runtime dep of `@riftydev/npm-client`)
- `@riftydev/eddy` (in `services/`, the opt-in fast-install resolver service — ADR-0182; hand-authored build, see below)

`apps/playground`, all test fixtures, and the workspace root `rifty-workspace` stay `private`. All published packages are under the `@riftydev` scope (the unscoped `rifty` name was blocked by npm as too similar to existing packages, so the umbrella ships as `@riftydev/sdk`).

### Isolate packages: manual draft channel, not in the tag

`@riftydev/isolate-host` and `@riftydev/isolate-guest` are built and gated like the rest (`build:libs`, `check:third-party-notices`, `sync:publish` + `check:publish-config-drift`), but the tag's filter excludes them (`--filter '!@riftydev/isolate-*'`) until the isolate goal is release-ready — user's decision, relayed by the manager thread 2026-12-03 (kill condition: `docs/backlog/epics/isolate-host-npm-delivery/map.md`). Without it a tag would version and publish both. `pnpm -r publish` (pnpm 11.5.2, `recursivePublish`) publishes one package at a time in dependency order and stops at the first failure; names already out stay out. `isolate-guest` is 14th of 19 and not on npm, OIDC cannot create a name: the first 13 publish, then it fails, and `ts-language-service`, `sdk`, `workbench`, `agent`, `isolate-host` stay at the old version — a partial release. Once `isolate-guest` exists, `isolate-host` (19th) would go out as a stable `latest` over its hand draft. On npm today: `isolate-host` only as the hand draft `0.1.0-draft.1` (`latest` + `next`), `isolate-guest` absent. Drafts go by hand with `--only` (below, «A single package's draft prerelease by hand»); `first-publish.sh` without `--only` and `setup-trusted-publishers.sh` without `--only` skip both.

The filter is copied in `release.yml` (version + publish steps), `first-publish.sh`, `setup-trusted-publishers.sh` and the manual form below; `tools/checks/release-set.test.ts` runs it through `pnpm ls` and fails on a drifted copy, on a selection other than the built public packages minus the two, and on a released package depending on either.

To end the exclusion (each step before the next):

1. Bootstrap `isolate-guest` with a token: `NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/isolate-guest` (`--dry-run` first). `isolate-host` already exists.
2. Trusted publisher on both: `bash tools/publishing/setup-trusted-publishers.sh --only @riftydev/isolate-guest`, then `--only @riftydev/isolate-host`.
3. Remove `--filter '!@riftydev/isolate-*'` from every copy (the test names them in `COPIES`) and empty `EXCLUDED` (`= []`) in `tools/checks/release-set.test.ts`; update the counts and the isolate mentions here, in `README.md` §Packages («Seventeen names … in lockstep»), in the header comments of `release.yml`, `first-publish.sh`, `setup-trusted-publishers.sh`, in `packages/isolate-host/README.md` §Sandbox template, and in `tools/publishing/third-party-notices.mjs` (`PUBLISH_ROOTS`) — 19 names per tag.
4. The next tag publishes both at the tag version on `latest`.

Host only (the epic's 2026-11-25 decision keeps `isolate-guest` off npm): skip step 1 and guest's half of step 2, narrow every copy to `--filter '!@riftydev/isolate-guest'` and `EXCLUDED` to `['@riftydev/isolate-guest']` (18 names per tag).

Release notes: the `rifty-release` skill writes a tag's notes from the CHANGELOGs; the isolate packages' entries are not part of a tag's release, so they stay out of its notes while excluded.

## Single source of truth

`tools/publishing/sync-publish-config.mjs` (`pnpm sync:publish`) regenerates every `packages/*` + `@riftydev/shadow-registry` publish block + `tsup.config.ts` from one SPEC. Edit it when you add a package, change `sideEffects`, add a subpath export, or bump the baseline version. **`@riftydev/eddy` is the exception**: it's a service with a `bin` CLI entry (not a library subpath), so its `package.json` + `tsup.config.ts` are hand-authored and live outside the SPEC — `sync:publish` doesn't touch it (ADR-0182).

## Local dry-run (no network)

```bash
pnpm install
pnpm build:libs                                   # produce dist/
pnpm --filter @riftydev/vfs pack --pack-destination /tmp/rifty   # inspect a tarball
tar -tzf /tmp/rifty/rifty-vfs-0.1.0.tgz           # dist/ + package.json + README + CHANGELOG (+ LICENSE on release)
```

CI's `build` job runs `pnpm build:libs` on every PR, so the publish build can't silently rot.

## Third-party notices

Like Vite's `LICENSE.md` section of bundled dependencies: one generated file per package, no license texts in bundles.

Decision — the user, 2026-11-24 (manager thread cf2ae711): «ок» to the manager's «Предлагаю сделать как Vite»: (1) count only packages the bundler inlined and whole files copied into `vendor/`/`generated/`, not lines or fragments; (2) one notices file per published package, generated at build from the bundler's own list, hand-kept only where upstream ships no license file; (3) no license texts in bundles, only a link line; (4) one pre-publish check that every counted input is in the file, no search for foreign code by content. The user asked for «какой-то компромисс» and «общепринятые практики» after calling the stricter first version (a notice inside every file, content search) «бюрократия». Accepted with it: a `guest.js` taken out of its package carries only the link (webpack does the same). Already published versions are fixed by the next release — the manager's default, the user's to change.

- `pnpm build:libs` ends with `tools/publishing/third-party-notices.mjs --write`: for each publishable package it reads the bundler's own input list per emitted file — tsup sourcemap `sources`, or `.bundle-inputs.json` that the esbuild-direct builds write from their metafile (isolate guest/host, Workbench assets incl. the copied `.wasm`) — and writes `dist/THIRD_PARTY_NOTICES.md` (dist is already in `files`).
- Counted: npm packages the bundler inlined (license files from the package's own dir) and whole files under `generated/`/`vendor/` dirs, bundled or packed as is. Fragments are not counted.
- Manual records, `tools/publishing/third-party-manifest.json`: each `generated/`/`vendor/` dir → the upstream files it holds (`files`), upstream npm package + version (license files from the installed package; version mismatch is red) or, for a non-npm upstream such as Node's `lib/`, name/version/license/licenseFiles, the `sources.json` key its version must equal (`sourcesKey`; a dotted path names a nested pin, `node.version`), and what rifty changed; `unshipped` (the unit that ships it: `<area>/<slug>` of an existing `docs/backlog/<area>/<slug>.md` with a `status:` front matter line, else red) on a `generated` record no package uses yet — the record is then not «used by no package», and a package that does use it is red until that unit drops the mark; rifty's own files in those dirs (`firstParty`); texts a package does not ship (`npm`, files in `tools/publishing/third-party-licenses/`: clean-git-ref, diff3, pako's Zlib part, Go's license for esbuild-wasm's `wasm_exec.js`). A record covers exactly its own package/file; no other license or NOTICE file in the tarball stands in for it. Records work or are red: listed files exist; an `npm` or non-npm record has non-empty texts; no file is both `firstParty` and in `files`; every file of a `vendor/`/`generated/` dir, at any depth, is in `files` (paths relative to the dir) or `firstParty`; an `npm`/`generated` record no package uses is red (a version bump renames the key; its text must not vanish silently).
- Every emitted JS file that bundles counted code ends with `/*! For third-party licenses see dist/THIRD_PARTY_NOTICES.md of this npm package */` (esbuild/tsup `footer`; tsup packages via `noticesLink` in the sync SPEC). tsup puts it in every file with code of such a package, not only the chunks holding third-party code. Manager, 2026-11-25: not narrowed to the chunks with third-party code — that needs a plugin over chunk inputs; the cost is ~1.5–2 KB min / ~0.5–0.7 KB gzip in the packed client bundles (generic +478 B gzip), within budget.
- Categories: every packed file is in exactly one, else red by name — (a) a build output with a bundler input list (a recorded `.bundle-inputs.json` or a `.js`/`.cjs`/`.mjs` map in any packed dir), every input a file in the repo (a recorded list is never replaced); (b) metadata by exact name at the package root: `package.json`, `README`/`CHANGELOG`/`LICENSE` (or `LICENCE`), each bare or `.md`/`.txt`, `THIRD_PARTY_NOTICES.md`; (c) a source file in a `vendor/`/`generated/` dir (its own input, covered by the manifest); (d) a `.js`/`.cjs`/`.mjs` map next to its packed (a) file; (e) a declaration tsup emitted for own code (no `resolve` in the tsup config code, no `--dts-resolve` in the package scripts; it pairs a packed JS output or an own declaration imports it, through declarations only); plus `dist/THIRD_PARTY_NOTICES.md`.
- Gate: `pnpm check:third-party-notices` (`pr:check` build stage after `build:libs`, run by CI `build`; `release.yml` and `first-publish.sh` after the build, before publish) reads `pnpm pack --dry-run` (the packer `pnpm publish` uses) per package: the categories above, the manifest rules, the packed notices file equal to the one derived from the bundler inputs, the footer in every file with a counted input, no footer without a packed notices file, no package without `dist/`.
- Trust boundary: whole third-party files live only in `vendor/` and `generated/`. A third-party file put into an ordinary source dir (or written by hand into a build output) counts as rifty's own: there is no search by content — the user's decision, 2026-11-24. This is the mechanism's limit, not a promise; a two-stage build whose intermediate artifact sits outside `generated/` is the same case.
- Residuals: hand-ported code is no bundler input of its own kind — `packages/agent/src/pi-cli` (ADR-0569) ships its notice in `packages/agent/THIRD_PARTY_NOTICES.md`, kept by hand; esbuild's `(disabled):x` stubs (empty modules for a `browser: false` entry) are not inputs; what emscripten's runtime put inside `quickjs.wasm`/`sql-wasm.wasm` is counted at package level, as upstream ships it; a `guest.js` taken out of its package carries only the footer line; upstream's own header comments stay in the bundled code (e.g. TypeScript's Apache header); versions published before this (runtime-js 0.6.0–0.11.0, workbench 0.1.0–0.11.0, shadow-registry 0.7.0–0.11.0, ts-language-service 0.1.0–0.11.0) lack notices until the next release.

## Changelog fragments

Each PR writes its entries as a fragment, one file per affected package: `<pkg dir>/changes/<slug>.md` (root `changes/` for the root `CHANGELOG.md`), `<slug>` = branch name with `t3/` dropped and every other `/` turned into `-` (`codex/foo` → `codex-foo`; the fold refuses anything under `changes/` but flat `*.md` files), content = the bullet(s) it would put atop Unreleased. Parallel PRs then add distinct files instead of racing for one CHANGELOG line (2026-11-29: 11 of 13 merge conflicts were that line).

- `pnpm changes:fold` (`tools/publishing/fold-changes.mjs`) moves every fragment above its CHANGELOG's newest entry (under `## Unreleased`/`## [Unreleased]` when that heading comes first, else above the first bullet or heading after the title) and deletes it. Order: newest first by the first-parent commit on main that added the fragment (merge order); a fragment with no adding commit (uncommitted, shallow history) counts as newest; ties by path.
- When: before each release, as its own docs-only PR (rifty-release skill step 1); the tag goes on a commit with no fragment left. `CHANGELOG.md` is packed, `changes/` is not (`files`), so an unfolded fragment would be missing from npm: `release.yml` runs the fold and fails on any diff.
- Direct CHANGELOG.md edits from older branches still merge; both forms coexist until the next fold.
- `tools/publishing/first-publish.sh` (manual) has no such guard: fold first.

## Releasing (automated, on a tag) — tokenless OIDC

`.github/workflows/release.yml` triggers on a `v*` tag, rejects anything except stable SemVer `vX.Y.Z`, then: installs → fails on any unfolded changelog fragment → sets the version of every package it publishes to the tag → `pnpm build:libs` → `pnpm check:third-party-notices` → copies `LICENSE` into each package → `pnpm publish` filtered to **`./packages/*` minus `@riftydev/isolate-*` + `@riftydev/shadow-registry` + `@riftydev/eddy` only** (17 names) with `--access public --no-git-checks --provenance`. pnpm rewrites `workspace:*` to the tag version (at pack time, *before* the auth handshake) and applies each `publishConfig`.

**No NPM_TOKEN.** Auth is **npm OIDC trusted publishing**: with `id-token: write`, pnpm mints a short-lived token from GitHub's OIDC and publishes with build provenance — no long-lived secret in the repo. The bootstrap below makes that work.

> ⚠️ Never run a bare `pnpm -r publish`: the workspace also contains non-`private` integration fixtures (`tools/integration-fixtures/*`) that must never reach npm. Always use the scoped filter above.

After each name's one-time token bootstrap and trusted-publisher setup, tagged releases ship the 17 names tokenlessly.

### Tooling-version floor (do not regress)

Tokenless OIDC has exact minimums, all satisfied by the repo + workflow:

| Tool | Floor | Notes |
|---|---|---|
| pnpm | **≥ 11.1.3** | Pinned **`pnpm@11.5.2`** via `packageManager`; `11.0.x` (old `11.0.8` pin) 404s on OIDC publish ([pnpm#11513]). CI reads the version from `packageManager`. |
| npm CLI | **≥ 11.5.1** | GitHub runners ship older, so `release.yml` runs `npm install -g npm@latest`. |
| Node | **≥ 24.0.0** | `engines` floor; `node-version: 24` resolves to it (≥ npm OIDC's 22.14.0). |

setup-node uses **no `registry-url`** (it would write an `${NODE_AUTH_TOKEN}` placeholder `.npmrc` that fights the OIDC fallback) and **no `NODE_AUTH_TOKEN`**.

```bash
# cut a release once the one-time setup below is done:
git tag vX.Y.Z
git push origin vX.Y.Z        # → release.yml builds & publishes the 17 packages, tokenless
```

## One-time setup (out of repo) — two phases

OIDC trusted publishing **cannot create a brand-new package name** (npm has nothing to attach the trust policy to — [npm/cli#8544]), and there is **no scope/org-level** trusted-publisher setting — it's strictly per-package. So the *first* publish of each name needs a token; every release after that is tokenless.

### Phase 0 — claim the names

Create the **`@riftydev` org** on npmjs.com (free for public packages) so the scope is yours. All published packages are scoped to `@riftydev` (umbrella is `@riftydev/sdk`). If the scope is taken, rename: change `name` in each `package.json`, the SPEC keys + `REPO_URL` in `tools/publishing/sync-publish-config.mjs`, then `pnpm sync:publish`.

### Phase 1 — bootstrap-publish each name ONCE with a token

Do not rerun the unfiltered command against a live scope; it is the fresh-scope
procedure. Bootstrap each later name separately with `--only` before a tag can
publish the full lockstep set.

No CI secret needed. Since the names don't exist yet, a granular token can't pre-select them — create a short-lived **granular token** with **All packages + Read and write + Bypass 2FA** (npm removed classic/automation tokens in Nov 2025; bypass-2FA is required for the non-interactive script). Put it in `$NPM_TOKEN` and run:

```bash
pnpm install
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --dry-run   # packs the tag's 17, publishes nothing
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh             # the real publish
```

To bootstrap a **single new name later**, scope it with `--only` so the existing names aren't re-published:

```bash
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/new-package --dry-run
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/new-package
```

For the agent's first publication, run the same scoped flow before its first
tagged release:

```bash
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/agent --dry-run
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/agent
bash tools/publishing/setup-trusted-publishers.sh --only @riftydev/agent
```

A single package's draft prerelease by hand (done for `@riftydev/isolate-host@0.1.0-draft.1`, 2026-11-25): set the version in that package's `package.json` only for the run (the repo keeps `0.1.0`; `release.yml` sets versions from the tag), pass `--tag next` — `pnpm publish` puts even a prerelease on `latest` without it — then `git checkout` the `package.json`. A new name's first version is its `latest` too, whatever `--tag` (seen: `latest` and `next` → `0.1.0-draft.1`). npm also adds a stub version `0.0.0-stage` ("placeholder for staged publishing") to a new name; the registry answered 404 for ~5 min after the publish succeeded.

```bash
sed -i '' 's/"version": "0.1.0"/"version": "0.1.0-draft.1"/' packages/isolate-host/package.json
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/isolate-host --tag next --dry-run
NPM_TOKEN=<granular-token> bash tools/publishing/first-publish.sh --only @riftydev/isolate-host --tag next
git checkout packages/isolate-host/package.json
```

The script runs `build:libs`, bundles `LICENSE` into each package, and publishes the tag's set (`./packages/*` minus `@riftydev/isolate-*` + `@riftydev/shadow-registry` + `@riftydev/eddy`, `--access public`; or just `--only`'s filter). The token is read from `$NPM_TOKEN` and **never written to disk** — a throwaway npmrc holds the literal `${NPM_TOKEN}` placeholder that pnpm interpolates at read time, and it (plus the `LICENSE` copies) is removed on exit. Equivalent manual form:

```bash
pnpm build:libs
for d in packages/*/ tools/shadow-registry/ services/eddy/; do cp LICENSE "$d/LICENSE"; done
# auth via `npm login` or ~/.npmrc //registry.npmjs.org/:_authToken=..., then
# (--access public is mandatory for @riftydev/*):
pnpm -r --filter "./packages/*" --filter '!@riftydev/isolate-*' --filter "@riftydev/shadow-registry" --filter "@riftydev/eddy" \
  publish --access public --no-git-checks
```

The tag's 17 names now exist on the registry. Of the excluded two, `isolate-host` exists as a hand draft and `isolate-guest` not yet (§Isolate packages). Revoke the token after Phase 2.

### Phase 2 — add a GitHub Actions trusted publisher to EACH package

On npmjs.com, for **each** published package → **Settings → Trusted Publisher → GitHub Actions**, fill (all **case-sensitive**; npm validates only at publish time):

| Field | Value |
|---|---|
| Organization or user | `rifty-labs` |
| Repository | `rifty` (name only, **not** `rifty-labs/rifty`) |
| Workflow filename | `release.yml` (filename only, with extension) |
| Environment | *(leave empty)* |
| Allowed actions | tick **npm publish** |

To skip the per-package toil: `bash tools/publishing/setup-trusted-publishers.sh` — idempotent, covers the tag's 17 names (the `release.yml` filter) via `npm trust github` (npm ≥ 11.15.0); `--only <name>` scopes a rerun. **Tokens don't work for trust ops** (granular + Bypass 2FA → 403, per npm docs) — the script needs an interactive `npm login` session; on the first browser 2FA prompt tick **"skip 2FA for 5 minutes"** and the rest of the loop passes silently. The package must already exist either way (Phase 1).

**Repository transfer** (as `vanilla-wave/rifty` → `rifty-labs/rifty`, 2026-12-06): OIDC signs for the new owner, so no tag publishes until each package trusts it. Re-run the script; it adds the new entry beside the old one (npm allows several configs per package since 2026-09) and skips a package that already has it. If the registry refuses a second config, revoke the old one first and re-run. The old entry no longer matches any token — remove it either way: `npm trust list <pkg> --registry=https://registry.npmjs.org`, then `npm trust revoke <pkg> --id <id> --registry=https://registry.npmjs.org` (same login session; 2FA as above). `tools/checks/release-set.test.ts` pins manifests and `netlify.toml` to the script's `REPO` and, in CI, `REPO` to `GITHUB_REPOSITORY`.

### After that

Every `git push origin vX.Y.Z` publishes the 17 packages tokenlessly via OIDC with provenance. **The repo must stay PUBLIC** — provenance silently emits nothing for a private repo.

A `404`/`ENEEDAUTH` at publish almost always means: a trusted-publisher field typo (owner / repo-name-only / workflow-filename / environment case), a missing `id-token: write`, a stray `NODE_AUTH_TOKEN`, or pnpm pinned below 11.1.3.

[pnpm#11513]: https://github.com/pnpm/pnpm/issues/11513
[npm/cli#8544]: https://github.com/npm/cli/issues/8544
