# ADR 0391: Attest copyable runtime asset exceptions to the esbuild retirement gate

Status: Accepted
Date: 2026-09

## Context

ADR-0390 publishes the existing browser compilation inside Workbench. The
esbuild-retirement gate's blanket WASM/2 MB heuristics now reject QuickJS,
SQLite, cjs-module-lexer and two compiler outputs. Isolated gate: five failures;
packed Chromium consumer: PASS. Independent `assets_red_review` checked the
prior criteria and ADR-0316/0371: their esbuild provenance decisions remain.

## Decision

Keep all old gates. Under `packages/workbench/dist/assets/` only:

- Admit exact QuickJS/sql-wasm filenames, byte sizes and SHA-256 values.
- Exempt two exact compiler output filenames/size/SHA-256 values from the
  2 MB ceiling. Other content checks still run on those files.
- Exempt only cjs-module-lexer2.2.0's exact inline WASM literal (22,167 decoded
  bytes, SHA-256 b40099ca01477f581bd752acc8ed6d25c14b0e8beb9a00e0dc1744a2b041a104)
  from the WASM/base64 detector. Unknown adjacent literals still fail.

Concrete pins live in the gate. Updating a compiler output requires a reviewed
pin update and actual browser proof. This is distribution of the same existing
compiler/client graph, not a second esbuild client derivation or WASM source.
The esbuild member remains exclusively in its attested installed package.

Candidates: exclude assets directory or raise name-based limits — rejected,
would admit renamed payloads; source-map provenance analyzer — unnecessary
new machinery; exact two compiler fingerprints — selected despite update cost.

## Consequences

Existing path/reference/packlist/generated-client and gzip/base64 checks remain.
Negative probes substitute real esbuild bytes under admitted names, mutate
allowed WASM, add unknown inline WASM and exceed compiler limits. Since
2026-11-24 the TypeScript worker pin excludes its hash-named sibling-chunk
imports (§Corrections, with what it stops seeing), so ordinary runtime edits no
longer re-pin. No ADR is superseded.

- 2026-10-20 — upstream-twin runtime changes regenerate TypeScript-worker chunk imports; exact size stays 10,022,664 bytes. Pin refreshed; packed toolchain surface (15 first-party/73 external tarballs, Chromium agent/build) and retirement gate pass. No directory/size exemption added.
- 2026-10-20 — file-stdout imports refresh that same 10,022,664-byte worker to SHA-256 `03b5b25a62685f215f32e2173a028bb04ec1d1e0a7ae4ee16e17dfd23f085725`; packed toolchain surface and exact retirement gate pass.
## Corrections

- 2026-11-24 — TypeScript worker pin stops following runtime edits (user «ок»,
  manager thread cf2ae711). Cost since 2026-11-21: 48 re-pin commits on 26 PRs;
  of 27 conflicted main merges 11 hit the gate file (4 only it), 5 this ADR; 5
  CI runs red only here; runtime PRs merged one at a time. Fact (main ± one-char
  edit in runtime-js, vfs, kernel; #421 round 5 rebuilt): only the worker's
  leading `import … "./chunk-HASH.js"` lines change (renamed; +30 bytes = one
  added) and the `import("./module-loader-HASH.js")` hash; 15 main builds
  10-20…11-24 (15 raw pins, 3 sizes) give one pin.
  Rule (`compilerOutputPin`, opt-in per pin via `siblingImports`; the
  `chunk-YYL3CQII.js` pin stays whole-file). Pinned: the worker body — all
  after its leading imports — with hashes zeroed only for built siblings.
  Header: only esbuild-form lines (`import "./chunk-XXXXXXXX.js";`,
  `import {\n  a,\n  b as c\n} from "./chunk-XXXXXXXX.js";`) of chunks built in
  `dist/assets`, at most 2048 bytes (3× the largest of 249 built workers and
  15 main builds, 630–682 bytes); over → violation naming both sizes. A
  rejected leading import line → its own violation, no pin printed (re-pinning
  it would bring re-pins back): extend the form or fix the build. Each
  check has a file it alone rejects: form — code or a tab inside `{…}`;
  built sibling — `import "./chunk-NOPENOPE.js"`, body
  `module-loader-NOPENOPE`; ceiling — 100 000 repeated bindings. Token-in-body
  and no-repeat checks removed: under the ceiling they only narrowed an
  already bounded channel. Compiler version, injected code, body size stay red
  (unit mutants; real-build mutants in PR #447).
  No longer seen (the price): the worker's linkage — which built siblings it
  imports, in what order, which bindings. An esbuild chunk hash covers the
  hashes it imports, so the old exact pin indirectly fixed the content of the
  worker's whole transitive chunk graph, `module-loader` included; now those
  siblings meet only their own checks (2 MB ceiling, WASM/base64/gzip, map
  tokens), like any other entry's chunks. Red before, green now: a static
  import of a new built sibling ≤2 MB with foreign runtime and no signature;
  of the exempt 4.9 MB `chunk-YYL3CQII.js`; a swapped sibling exporting
  `__commonJS`/`__toESM`; reordered imports (side-effect order); lines or
  bindings that repeat, go unused, shadow a global (`Object`) or are keywords (invalid JS);
  the `module-loader` hash pointing at another built one — all within 2048
  header bytes.
  Not reproduced on a real runtime edit: an alias or reordered worker header
  (unit tests only).
  Rejected: hash placeholder only (an added chunk line still re-pins); unsplit
  worker build (copies runtime into the pinned body); source-map provenance
  (rejected above). Re-pin only on the worker's own content (TypeScript,
  ts-language-service, worker entry, esbuild or build config, a module moving
  into/out of its body): copy the pin from the gate's violation, browser proof
  in the PR, no ADR line. ADR line only when the admission rule changes.

- 2026-10-20 — ADR-0541 native resource-fetch imports change the TypeScript
  worker fingerprint (+30 bytes); re-pin exact bytes/SHA only. Compiler chunk,
  2 MB ceiling and negative payload tests unchanged; packed consumer proof.
- 2026-10-20 — Fetch abort/finalization correction changes hashed imports again;
  TypeScript worker byte size unchanged, exact SHA re-pinned. Same ceilings.
- 2026-10-20 — Fetch bootstrap process-cache repair changes the import hash;
  same TypeScript worker byte size and ceilings, exact SHA re-pinned.
- 2026-10-20 — Merge main7f8d0e8d7 (no-COI child transport): resolve competing
  TypeScript worker pins from the merged build, not either parent. Byte size
  unchanged; ceilings and negative probes retained.

- 2026-10-20 — integrate Fetch main40837803b with upstream esbuild: derive the TypeScript worker pin from the combined build; exact bytes/hash only, all other ceilings unchanged.
- 2026-10-20 — correct the two size claims above Corrections: current TypeScript worker is 10,022,694 bytes, SHA-256 `86a44c9e749fe4d5fcc318e2f77542e63c6f53db55463eddab2cca52a942d38b`. `tools/checks/esbuild-legacy-retirement.mjs` remains the authority.
- 2026-10-20 — PR #379 import ordering changes six hashed imports in that worker, no compiler body bytes. BASE rebuild reproduces the previous hash; current 10,022,694-byte output is SHA-256 `233d8b195a32eb12f7f8875c28ec7921d641af42ef027cb5250a02c1b3e922e4`. Exact pin updated; ceilings and negative-payload criteria unchanged.
- 2026-11-17 — PR #400 merges main a639e0810 (#402 UTF-8 BOM): competing TypeScript worker pins resolved from the combined `pnpm build:libs`, not either parent — 10,022,686 bytes, SHA-256 `b05c95ee2ae8a24de9ed364d003ab384e2637553190c6e0165e9cc34f0465de3`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-17 — PR #399 (process brand, ADR-0345 §Corrections) rebased on main 8d2efa6ad: its `process-own-identity.ts` helper renames five hashed chunk imports in that worker, no compiler body bytes. main rebuild reproduces `b05c95ee…`; the combined `pnpm build:libs` gives 10,022,686 bytes, SHA-256 `09240d003c45466130c6c86bd3c442a197c81a294ddfce6a15e150711683187e`. Exact pin updated; ceilings and negative-payload criteria unchanged.
- 2026-11-18 — PR #403 (`node:zlib` ceiling reasons) on main a187ce3e0: the `zlib.ts` reason strings rename six hashed imports in that worker (five `chunk-*`, one `module-loader-*`; 44 bytes), no compiler body bytes. Rebuild with main's `zlib.ts` reproduces `09240d00…`; `pnpm build:libs` at the branch gives 10,022,686 bytes, SHA-256 `d14abe45e285f126794a0dbcf61fda7c4cc1293e51e4c31eb30a9dac8192875f`. Exact pin updated; ceilings and negative-payload criteria unchanged.
- 2026-11-18 — PR #406 (no-COI command sync fatal, ADR-0445 correction) on main 35f54d9e4: the runtime-js `./internal` exports and the `NodeProcessExit` fatal change rename six hashed imports in that worker (five `chunk-*`, one `module-loader-*`; 47 bytes), no compiler body bytes. main rebuild reproduces `d14abe45…`; `pnpm build:libs` at the branch gives 10,022,686 bytes, SHA-256 `294718dc35e39febd79162188dbcbaa648a86eaddf7879c64e13f18b08fc2597`. Exact pin updated; ceilings and negative-payload criteria unchanged.
- 2026-11-18 — PR #408 (no-COI `[eval]` bindings restore) on main b3a4f0a88: `module-loader/loader.ts` renames one hashed import in that worker (`./module-loader-GTKXHMUA.js` → `./module-loader-UWXZE6K3.js`, 8 bytes), no compiler body bytes. BASE-source rebuild reproduces `294718dc…`; `pnpm build:libs` at the branch gives 10,022,686 bytes, SHA-256 `e9ee14f760f3f9f428260fb2ab48f5c5c8a4567d90c96112d0343a506405d207`. Exact pin updated; ceilings and negative-payload criteria unchanged.
- 2026-11-18 — PR #405 (isolate host, ADR-0557) runtime-js/io changes rename shared chunks the TypeScript worker imports; no compiler body bytes. Main BASE rebuild reproduces `d14abe45…`; the branch build is 10,022,686 bytes, SHA-256 `186e74d86c022b7c988d45f73c8e19474e23cfaa807c1eabfe647694258eb364`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-18 — PR #405 merges main (#406): competing TypeScript worker pins resolved from the combined `pnpm build:libs` — 10,022,686 bytes, SHA-256 `87399241d1dae7cdec68fb839b5fae0d70dce18a14f2082eb42e31bbd12a92b8`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-18 — PR #405 merges main 954ef45e8 (#408): competing TypeScript worker pins resolved from the combined `pnpm build:libs` — 10,022,686 bytes, SHA-256 `cd14987cbefdfebcc82eb71f092607939cce5102f831cfe4279746756765c1b8`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-22 — PR #421 (ADR-0571: runtime-js fatal report, CJS factory, loader) on main 50c9d8bf1: the worker keeps 10,022,686 bytes; its runtime-js chunk imports are renamed (same byte count), compiler body not edited. `pnpm build:libs` at the branch gives SHA-256 `712548d99732c08ecb3ca3441d25b4379c0d9ad0a5a648875b41f7a8e333fd86`. Exact pin updated; ceilings and negative-payload criteria unchanged. Not diffed against a BASE rebuild.
- 2026-11-22 — PR #421 merges main c2621b50c (#416): competing TypeScript worker pins (main `d9cb6063…`, branch `712548d9…`) resolved from the combined `pnpm build:libs` — 10,022,686 bytes, SHA-256 `b7b64e642bb581dcda3bd9b3caa2180ed5d15e06939a58867b30554b13c5dcbf`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 3 (runtime-js inspect, CJS compile error back to main's, realm trap) on the merged tree: 10,022,686 bytes, SHA-256 `aaa1bec1ebcb64f5d4664637ae48e3888021a3f29906a3c06503cd1a6e662205`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 merges main 11b9397ee (#420, #418): competing TypeScript worker pins (main `4202dbea…`, branch `aaa1bec1…`) resolved from the combined `pnpm build:libs` — 10,022,686 bytes, SHA-256 `2050d35b4342dceaf697493bafd7d0ebec2cf00eb71ee654fcdef9877f4d5033`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 4 (runtime-js rollback of the browser-host realm terminal, inspect array keys): 10,022,686 bytes, SHA-256 `84769ba51931f1cd3f2bd4f0b7582fe51495ba7b3d7c05df808545d0b7ae985d`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 4 fix (runtime-js inspect array keys): 10,022,686 bytes, SHA-256 `72872751656252e8ee7d74bc57cdf2bac2aebee8eb8ebf7176d6684c1cb85313`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 5 (runtime-js: Node's fatal report behind the isolate switch; the worker's shared runtime-js chunk names grow by 30 bytes, compiler body not edited): 10,022,716 bytes, SHA-256 `0825b99e76a7971182db6fecc38649ffe998304ef4b5bc126e25d237d2de6d37`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 6 (runtime-js isolate report shape; merged main f5c232b3d): 10,022,716 bytes, SHA-256 `6b7e40dcd6879e69dc6df943565acaef5616814966b5bba5104d5cdd8e1b7dc1`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 7 (runtime-js isolate report projection): 10022716 bytes, SHA-256 `90c27d1b966e58455bcce5e6f99eb63ff663624e67c9d662749c903e4d124d59`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 round 7 fix (runtime-js isolate report reads code by descriptor): 10022716 bytes, SHA-256 `5e8f997458900232b4733b0e4e3d11d2f4af082d08828aafddc2317217195f3b`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 Greptile fixes (runtime-js fatal report message lines, quoted keys): 10022716 bytes, SHA-256 `98a03e00e35e109dc377657dd05771cae58f243c04adf9d3ce897ec7ea3996fe`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #421 message-line mark fix (runtime-js fatal report): 10022716 bytes, SHA-256 `8103b039e289c6832ba66b962f5bee86709f2e2f8c49a445832cb024c5e033c9`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #425 frame-name and `Function` helper fixes (runtime-js timers, nextTick, CJS rewrite): 10022716 bytes, SHA-256 `66dd225c4b22f0aff6bc65d175237662196634ee0f421f5df921b1c0dc85ec69`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #425 cross-review round 1 (runtime-js timers, loader `stack` read, CJS helper names): 10022716 bytes, SHA-256 `7eaa2d25d4b09cf190342315c1a37fec8a14f5211dfc31d50fe82a969230106e`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-23 — PR #425 cross-review round 2 (runtime-js timers: Node's clearTimeout and listOnTimeout conditions): 10022716 bytes, SHA-256 `414f3d8115ec7a6074b394ef4b25dc1f02d7af147731c8bbd8c5779af3b6f1ba`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #432 `process.umask` (runtime-js process, shared `outOfRange`; only shared-chunk import names change): 10022716 bytes, SHA-256 `564b2245a7353b9d9d1327c77493718e2a1cfebe0218dcef2627ad690a1561c5`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #435 on top of #432 (runtime-js `./internal` exports `describeReceived`, `inspect`, `format` for the isolate guest; only shared-chunk import names change): 10022716 bytes, SHA-256 `1c536b4c7598bcf2a57c11fc80c89ed45d3064af9763b1cf46ad9632a09fe399`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #433 stream hook dispatch on top of #435 (`@riftydev/io` Writable/Duplex/Transform; only shared-chunk import names change): 10022716 bytes, SHA-256 `45b119245b80bd054a8e1ec8784030df5eb6f86f2dd4e2197727cd6029abc5e2`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #438 isolate ceiling modules on top of #433 (runtime-js `zlib.constants` in Node's order and shape; `./internal` exports `ZLIB_CONSTANTS`/`ZLIB_CODES`): 10022716 bytes, SHA-256 `fc955d6dbbcf04b9d626298d74986e5c22b590aff51ee949b92ec3706dd000d1`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #439 on top of #438 (runtime-js loader: a called/constructed computed global read checks its key at the read; beside `with` or a call of the identifier `eval` it keeps a load ceiling): 10022716 bytes, SHA-256 `ba692b20146bccd5db1b3099cb72f1845ba2c20f06e87392e445f353140fd634`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — PR #440 isolate `require` as Node `--no-require-module`, on top of #439 (runtime-js `declareNoEsmLoader`, `ERR_REQUIRE_ESM`, `process.features.require_module` getter, `import()` of an ES module rejects with the declared gap): 10022716 bytes, SHA-256 `3556c3cde751f727e88a242ca40c366cd2e568873beee1684cc84192f734fe49`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-24 — legacy `node:url`/`querystring` port on top of #440 (runtime-js generated Node v24.16.0 `lib/url.js`/`lib/querystring.js`, ADR-0574, review rounds 1–2 included; only shared-chunk content changes): 10022716 bytes, SHA-256 `f1cc5b33b7b5b82a5d53aadc6d7650cdff48f5b255a85d9520ef325c161da2c0`. Exact pin only; ceilings and negative probes unchanged.
- 2026-11-25 — PR #445 third-party notices: every Workbench asset ends with one constant footer line (`/*! For third-party licenses see dist/THIRD_PARTY_NOTICES.md of this npm package */`, 84 bytes with its newline). Worker body pin 10022118 bytes, SHA-256 `99d9acb6968693aa0698b9c81e572a79be82b4f45d6f75b08385caf3a28027a6`; compiler chunk renamed `chunk-YYL3CQII.js`, 4893502 bytes, SHA-256 `34024e353c789124ea33f3d8e791fdc43c8a86cbc24398e7c58380ffb63ec793`. Both +84 bytes, the footer only; ceilings and negative probes unchanged.
- 2026-12-09 — PR #733 links and modes (ADR-0596; ts-language-service host FS RPC carries link entries and the mount realm, `reserved` validated): worker body 10023318 bytes (+1200), SHA-256 `cec45c04fb17a09109f320dd4c1a14ce64caa6041f803ff8b2a3c9d72d883903`. Exact pin only; ceilings and negative probes unchanged.
