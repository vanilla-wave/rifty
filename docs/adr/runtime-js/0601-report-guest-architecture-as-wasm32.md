# ADR 0601: Report guest architecture as `wasm32`

Status: Accepted
Date: 2026-12

> TL;DR: `process.arch`, `os.arch()`, and `os.machine()` report `'wasm32'` from one source of truth (`NODE_PROCESS_IDENTITY`); `process.platform` / `os.platform()` remain `'rifty'` (ADR-0026 OS honesty stands).

## Context

ADR-0026 ratified `process.platform === 'rifty'` and `process.arch === 'wasm'`. Several npm packages declare `cpu: ["wasm32"]` for WebAssembly package targets (`@rolldown/binding-wasm32-wasi`, `@img/sharp-webcontainers-wasm32`, `@oxc-resolver/binding-wasm32-wasi`). None of the inspected npm packages publish `cpu: ["wasm"]`.

Measured against live Node v24.16.0 with real npm 11.21.3 and pnpm 11.5.2 (boundary preload over `process.platform`/`arch` and `os.platform`/`arch`/`machine`):
- Under `rifty`/`wasm`, both npm and pnpm skip every `cpu: ["wasm32"]` optional dependency (`@rolldown/binding-wasm32-wasi`, `@img/sharp-webcontainers-wasm32`), and direct `cpu: ["wasm32"]` dependencies fail `EBADPLATFORM` in npm (and `ERR_PNPM_UNSUPPORTED_PLATFORM` in pnpm under `engine-strict`).
- Under `rifty`/`wasm32`, both npm and pnpm install `@rolldown/binding-wasm32-wasi` automatically (`vite@8.4.2`), npm installs `@img/sharp-webcontainers-wasm32` + `@img/sharp-wasm32` (`sharp@0.35.6`), and direct `cpu: ["wasm32"]` dependencies succeed. pnpm selects the Sharp wrapper but skips its transitive WASM package, so Sharp still fails to load there. The Vite and Sharp lockfiles match `linux`/`x64` byte for byte. None of the inspected architecture readers (`rollup`, `lightningcss`, `@parcel/watcher`, `sass-embedded`, `esbuild`, `node-gyp-build`, `detect-libc`, `rolldown`, `sharp`) behave worse under `'wasm32'` than `'wasm'`.
- Keeping `process.platform === 'rifty'` avoids Linux-only OS probes (`/proc`, `/usr/bin/ldd`, `process.report`, ELF reads of `process.execPath`) in `npm-install-checks`, `detect-libc`, `lightningcss`, `@parcel/watcher`, `sass-embedded`, and `rolldown`.

Meanwhile `packages/runtime-js/src/builtins/os.ts` hardcoded `'rifty'` and `'wasm'` separately from `NODE_PROCESS_IDENTITY`, creating a second source of truth.

## Decision

1. **Amend ADR-0026's `arch` clause only:** `process.arch`, `os.arch()`, and `os.machine()` return `'wasm32'`. `process.platform` and `os.platform()` remain `'rifty'` (ADR-0026 OS honesty and rejection of `'linux'`/`'x64'` remain active).
2. `NODE_PROCESS_IDENTITY` supplies `platform` and `arch` to owners and children. As in Node 24, both properties are enumerable, configurable and non-writable. `os.platform()` and `os.arch()` follow redefinition and deletion on their process. Each same-realm child has its own module cache. Direct builtins and CommonJS and ES modules reached through `createRequire` share the child's process across callbacks. `os.machine()` and isolate `navigator.platform` retain the initial identity (`'wasm32'` and `'Rifty wasm32'`).
3. Unchanged values include `process.platform` (`'rifty'`), `process.report` (`undefined`), and `process.version` / `process.versions.node` (`v24.0.0` / `24.0.0`, tracked in `runtime-js/process-versions-node-honesty`).
4. No-COI project commands and `runBin` restore both descriptors at process exit
   (ADR-0581). A lost descriptor retires the Worker. Within one shell line a
   lost value refuses the next Node invocation by name.
5. Advance the strict toolchain handshake to v8 (ADR-0377, ADR-0487). A v7 host
   accepts only the ordinary `{ exitCode }` reply. A retiring `runBin` adds
   `retire: true` and the activation snapshot after checked flush. The SDK replaces
   the Worker from that image before returning `{ exitCode }`. If execution, flush
   or snapshot fails in a lost realm, the error carries `requiresTermination`.
   The host ends the peer and rejects with the original error without replay.

## Consequences

- **Breaking ABI change:** guest code testing `process.arch === 'wasm'`, `os.arch() === 'wasm'`, `os.machine() === 'wasm'`, or `navigator.platform === 'Rifty wasm'` must update to `'wasm32'` / `'Rifty wasm32'`. With no other platform constraints, packages declaring `cpu: ["wasm"]` or `cpu: ["!wasm32"]` now fail platform checks under npm and strict pnpm (while `cpu: ["wasm32"]` and `cpu: ["!wasm"]` now succeed).
- The guest CPU now satisfies `cpu: ["wasm32"]` in npm and pnpm. Both enforce OS constraints. For `libc: ["glibc"]` on `rifty`, npm rejects the package and pnpm skips the libc check because libc is unknown.
- `@riftydev/npm-client`'s `native-gate.ts` already accepts both `'wasm'` and `'wasm32'`, so rifty's own installer keeps the exact same package selection on all starters.
- Isolate guest bundle (`packages/isolate-guest/dist/guest.js`) grows by 2,443 bytes from merge base `92efd5ea6` (8,411,749 → 8,414,192 B).
