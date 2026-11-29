# Changelog

## [Unreleased]

- A project command whose realm retires after completing (`retire`, ADR-0581) reports its own effects; the Worker is still replaced.
- Document frozen prepared snapshots (`profile: 'frozen'`, named `compact` before release) for no-COI apply/build/saved reopen/reapply and the cold-cache install refusal text; no install policy change (ADR-0547).
- README and `SandboxCommandOptions.env` state that every no-COI `node` shares the toolchain Worker's JS realm: earlier commands' globals, builtin-module patches and state, intrinsics and `process` properties persist; rifty's `__rifty`/`__riftyImport` globals are visible (compat process.md).

- No-COI child processes require a controlling rifty Service Worker; report missing transport explicitly while SW-free file/command APIs remain available. Toolchain protocol v7 requires matching Worker assets (ADR-0539).

- Link the shared no-COI agent reference host with explicit initial preparation and saved open; remove automatic snapshot identity/force/reconciliation policy (ADR-0489/0490).

- Add captured toolchain.registryUrl and readonly registryConnected; project/agent npm install reports registry-missing without a connection. Toolchain protocol v6 requires matching copied assets (ADR-0487).

- Add early SandboxOpening.runtime.on, structural sandboxErrorKind and real boot/snapshot progress; preserve awaited readiness and restart subscriptions (ADR-0486).

- README links the browser support matrix (ADR-0469).
- Report no-COI Worker/threaded-WASM capability as the explicit worker_threads.Worker gap; shared memory allocation remains native (ADR-0470).

- Clarify checkCapabilities as synchronous realm presence; link active Workbench diagnostics without changing SDK behavior.

- Add stopResident: reuse whole-Worker replacement without resident replay,
  preserving activation recovery and dirty reporting; restart keeps its replay. ADR-0426.
- Document distinct namespaces for same-origin Workbench and SDK toolchain writers, including preferred-policy contention rejection.

- Deliver startup storage diagnostics to the existing logger on initial boot and restart; keep default backend loading separate from host namespace exports.

- Report a never-admitted command as failed even after Stop; a settled command's failed/unknown persistence marks the next restart's unflushedWrites.

- Add no-COI project filesystem methods and stateless command handles with streamed output, owned Stop and explicit Worker replacement.

- No-COI toolchain protocol is now v5 (v3/v4 never shipped). Upgrade the SDK and self-hosted toolchain Worker together; mismatched versions reject the handshake.
- Add explicit applySnapshot with validated input/conflict force and registry-free ordinary saved open; interrupted applications never impose install-status admission (ADR-0417/0420).

- Expose captured no-COI storage namespace/policy and startupTimeoutMs; report fallback reason and preserve configuration on restart; `sandbox.vfs` keeps the last booted report while a restart replacement starts (ADR-0419).

- Add toolchain.open({cwd, registryUrl}) for compatible saved installations; preserve dependency edits and require explicit install for missing/incompatible proof.

- Load the page VFS backend only for generic sandbox creation; import failure retains the visible memory fallback.

- No-COI toolchain defaults `node:vm` to rewrite; `vmEngine: 'quickjs'` restores
  real-realm execution. Selection reaches boot and survives restart; capability
  report discloses rewrite divergences (ADR-0383).

### Fixed

- Keep no-COI recovery in its controller; retain a detached fallback only during Worker replacement, preserving recovery after failed restart attempts.

### Added

- **No-COI resident tools and explicit restart (ADR-0377).** Toolchain
  sandboxes expose package-generic `startBin`, SW preview wiring and
  `restart({preview,beforeStart})`; restart restores the installed runtime
  binding snapshot without network and reports an unacknowledged public write.

- **Explicit shared-memory-free toolchain sandbox (ADR-0375).**
  `createSandbox({requireCrossOriginIsolation:false, toolchain:{workerUrl}})`
  handshakes one Workbench Worker and exposes frozen capability reporting,
  manifest install, and run-to-completion installed-bin execution. The
  toolchain option requires literal `false` plus only its nested Worker URL;
  union-typed options remain callable while specific overloads narrow returns.

- **`@riftydev/sdk/ts-language-service`** — subpath re-export for `@riftydev/ts-language-service`.

- **ADR-0131 — `sandbox.fs` for AI-agent file IO.** `createSandbox()` now exposes
  the runtime Worker-backed `fs.readFile()` / `fs.writeFile()` surface while
  keeping `sandbox.runtime` unchanged. PR #21 review: TSDoc now states the two
  load-bearing gotchas — `fs` paths anchor at the VFS root (not the guest cwd
  `/workspace`), and `sandbox.vfs` reports the PAGE-realm backend probe while
  the runtime Worker's backend can independently fall back to memory.

- **ADR-0071 — umbrella `@riftydev/sdk` package (EPIC B).** One-install front door over
  the `@riftydev/*` scope.
  - **B1 — subpath re-exports.** `@riftydev/sdk/vfs`, `@riftydev/sdk/io`, `@riftydev/sdk/kernel`,
    `@riftydev/sdk/runtime` (→ `@riftydev/runtime-js`), `@riftydev/sdk/wasi` (→ `@riftydev/runtime-wasi`),
    `@riftydev/sdk/net`, `@riftydev/sdk/npm-client`, `@riftydev/sdk/shell`, `@riftydev/sdk/terminal`,
    `@riftydev/sdk/service-worker`. Each re-exports the matching package verbatim, kept
    `external` at build time so the singleton state in io/kernel/vfs is shared,
    not duplicated (ADR-0070 D4, DD-1).
  - **B2 — `createSandbox(options)` façade.** Framework-free boot pipeline
    (capabilities → COI guard → VFS backend with memory fallback → service-worker
    registration → runtime worker) returning a live `RuntimeController`. The
    host-specific `workerUrl`/`serviceWorkerUrl` are inputs (EPIC E owns the
    template that produces them). Unit-testable via the `SandboxDeps` seam.
  - **B3 — `checkCapabilities()`.** Preflight gate wrapping runtime-js
    `detectCapabilities`.

### Changed

- `createSandbox` rejects a non-boolean `requireCrossOriginIsolation`, including
  explicit `undefined`, before VFS, service-worker or Worker boot;
  omitted/true/literal-false behavior stays unchanged.

- Corrected Vite host-wiring examples to use a production-emitted
  `@riftydev/runtime-js/worker?worker&url` asset with an ESM Worker build instead
  of an indirect package URL that Vite could not bundle.
- Clarified the SDK README host-wiring boundary: consumers still own COOP/COEP
  headers, bundler-resolved runtime Worker URLs, bundled same-origin `sw.js`
  from `@riftydev/service-worker/sw`, and same-origin WASM assets for
  sqlite/WASI use.
- Documented the SDK trust model and current resource-control limits; no runtime
  behavior changed.

### Fixed

- Public runtime, fs and toolchain operations fail fast with
  `SandboxRestartBusyError` while restart owns the replacement generation;
  `beforeStart` still receives a restored-generation-bound fs surface.
- Retained and fire-and-forget writes through `beforeStart` RuntimeFs share the
  public pending-write ledger, so a replacement reports them dirty when killed.
