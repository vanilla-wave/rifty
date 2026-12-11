# ADR 0601: Report guest architecture as `wasm32`

Status: Accepted
Date: 2026-12

> TL;DR: `process.arch`, `os.arch()`, and `os.machine()` report `'wasm32'` from one source of truth (`NODE_PROCESS_IDENTITY`); `process.platform` / `os.platform()` remain `'rifty'` (ADR-0026 OS honesty stands).

## Context

ADR-0026 ratified `process.platform === 'rifty'` and `process.arch === 'wasm'`. The npm ecosystem standardized on `cpu: ["wasm32"]` for WebAssembly package targets (`@rolldown/binding-wasm32-wasi`, `@img/sharp-webcontainers-wasm32`, `@oxc-project/binding-wasm32-wasi`); none of the inspected npm packages publish `cpu: ["wasm"]`.

Measured against live Node v24.16.0 with real npm 11.21.3 and pnpm 11.5.2 (boundary preload over `process.platform`/`arch` and `os.platform`/`arch`/`machine`):
- Under `rifty`/`wasm`, both npm and pnpm skip every `cpu: ["wasm32"]` optional dependency (`@rolldown/binding-wasm32-wasi`, `@img/sharp-webcontainers-wasm32`), and direct `cpu: ["wasm32"]` dependencies fail `EBADPLATFORM` in npm (and `ERR_PNPM_UNSUPPORTED_PLATFORM` in pnpm under `engine-strict`).
- Under `rifty`/`wasm32`, both npm and pnpm install `@rolldown/binding-wasm32-wasi` automatically (`vite@8.4.2`), npm installs `@img/sharp-webcontainers-wasm32` + `@img/sharp-wasm32` (`sharp@0.35.6`), direct `cpu: ["wasm32"]` dependencies succeed, lockfiles remain byte-identical to `linux`/`x64`, and zero inspected architecture readers (`rollup`, `lightningcss`, `@parcel/watcher`, `sass-embedded`, `esbuild`, `node-gyp-build`, `detect-libc`, `rolldown`, `sharp`) behave worse under `'wasm32'` than `'wasm'`.
- Keeping `process.platform === 'rifty'` avoids Linux-only OS probes (`/proc`, `/usr/bin/ldd`, `process.report`, ELF reads of `process.execPath`) in `npm-install-checks`, `detect-libc`, `lightningcss`, `@parcel/watcher`, `sass-embedded`, and `rolldown`.

Meanwhile `packages/runtime-js/src/builtins/os.ts` hardcoded `'rifty'` and `'wasm'` separately from `NODE_PROCESS_IDENTITY`, creating a second source of truth.

## Decision

1. **Amend ADR-0026's `arch` clause only:** `process.arch`, `os.arch()`, and `os.machine()` return `'wasm32'`. `process.platform` and `os.platform()` remain `'rifty'` (ADR-0026 OS honesty and rejection of `'linux'`/`'x64'` remain active).
2. **Single source of truth:** `NODE_PROCESS_IDENTITY` (`packages/runtime-js/src/builtins/process-identity.ts`) sets `arch: 'wasm32'`. `packages/runtime-js/src/builtins/os.ts` reads `platform()`, `arch()`, and `machine()` from `NODE_PROCESS_IDENTITY` rather than hardcoding literals. `packages/isolate-guest/src/guest/navigator.ts` already derives `navigator.platform` from `NODE_PROCESS_IDENTITY`, so it becomes `'Rifty wasm32'`.
3. **Out of scope:** `process.platform` (`'rifty'`), `process.report` (`undefined`), and `process.version` / `process.versions.node` (`v24.0.0`, tracked in `runtime-js/process-versions-node-honesty`).

## Consequences

- **Breaking ABI change:** guest code testing `process.arch === 'wasm'`, `os.arch() === 'wasm'`, `os.machine() === 'wasm'`, or `navigator.platform === 'Rifty wasm'` must update to `'wasm32'` / `'Rifty wasm32'`. Packages declaring `cpu: ["wasm"]` or `cpu: ["!wasm32"]` now fail platform checks under real npm/pnpm (while `cpu: ["wasm32"]` and `cpu: ["!wasm"]` now succeed).
- Real npm 11 and pnpm 11 running in rifty automatically select `cpu: ["wasm32"]` optional dependencies and admit direct `cpu: ["wasm32"]` dependencies without `EBADPLATFORM`.
- `@riftydev/npm-client`'s `native-gate.ts` already accepts both `'wasm'` and `'wasm32'`, so rifty's own installer keeps the exact same package selection on all starters.
- Isolate guest bundle (`packages/isolate-guest/dist/guest.js`) grows by 92 bytes (`8,409,518 → 8,409,610 B`: +2 B for `'wasm'` → `'wasm32'` plus +90 B from `os.ts` reading `NODE_PROCESS_IDENTITY` instead of duplicating literals).
