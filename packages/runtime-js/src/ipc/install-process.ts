/**
 * Node-shape `process` install for kernel-spawned Workers (ADR-0039, ADR-0157).
 *
 * Builds the unified {@link NodeProcess} (`../builtins/process.ts`) from the
 * kernel's {@link KernelProcessSpec} — pid/ppid/argv/env/cwd + stdio
 * MessagePorts + ADR-0045 fork-IPC — and installs it on `globalThis.process`.
 * `installNodeRuntime` is the pre-entry hook: it builds the process AND, gated
 * to Node workers, runs the rich extras (`patchPromiseForNextTick` for nextTick
 * ordering + `globalThis.Buffer` + `globalThis.global`). QuickJS-selected Node
 * workers return engine readiness; WASI/rewrite workers remain synchronous.
 *
 * Registers itself as the kernel's pre-entry hook at module load — host bundles
 * wire it in by importing this BEFORE `@riftydev/kernel/worker-entry`:
 *
 * ```ts
 * import '@riftydev/runtime-js/install-process';
 * import '@riftydev/kernel/worker-entry';
 * ```
 *
 * The kernel runs the hook after publishing the `KernelProcessSpec` and before
 * the user entry, so `kind: 'source'` scripts see a shaped `globalThis.process`.
 *
 * Before ADR-0039 the kernel installed this shim itself; the audit flagged that
 * as a Node-API leak, so runtime-js now owns it. Before ADR-0157 the pre-entry
 * installed a MINIMAL shim and `node-entry-bootstrap` re-swapped to the rich
 * `riftyProcess` — orphaning argv/cwd/stdin. Now there is ONE seeded process.
 */

import {
  type KernelProcessSpec,
  type WorkerSpawnSpec,
  globalProcessManager,
  readKernelProcessSpec,
  setKernelPreEntryHook,
} from '@riftydev/kernel';
import { Buffer } from '../builtins/buffer.ts';
import { readNodeEntryBootstrapIfPresent } from '../builtins/node-entry-runtime-config.ts';
import { setActiveNodeProcessBootstrap } from '../builtins/process-bootstrap-identity.ts';
import {
  NodeProcess,
  bindNodeProcessDescendantAuthority,
  patchPromiseForNextTick,
} from '../builtins/process.ts';
import { resolveVmEngineName } from '../builtins/vm/engine-config.ts';
import { QUICKJS_WASM_URL_ENV, ensureVmEngineReady } from '../builtins/vm/quickjs-loader.ts';
import { installWebGlobals } from '../builtins/web-globals.ts';
import { installCloneAdmission } from '../internal/clone-admission.ts';
import { installRealmStackHook } from '../internal/error-stack-hook.ts';
import { installMessagePortReference } from '../internal/message-port-ref.ts';
import { installNodeStartupOptions } from '../internal/node-startup-options.ts';
import { installGlobalAlias, installWorkerRealmCompat } from './worker-realm-compat.ts';

/** Host bootstrap key for the QuickJS asset consumed by this pre-entry installer. */
export { QUICKJS_WASM_URL_ENV };

/**
 * The `process` shim installed for kernel-spawned children. Alias of the unified
 * {@link NodeProcess} (ADR-0157) — kept as a named export for the public
 * `./install-process` subpath. `@riftydev/runtime-wasi`'s worker entry expects
 * the structural contract (pid/ppid/argv/env/cwd/stdout/stderr/exit + ADR-0045
 * fork-IPC `send`/`disconnect`/`on`).
 */
export type NodeProcessShim = NodeProcess;

/**
 * Build a Node-shape `process` from `spec` and install it on `globalThis` as a
 * non-enumerable, configurable value. Idempotent — re-installing overwrites.
 *
 * `exit(N)` throws an Error tagged `code === 'RIFTY_PROCESS_EXIT'` with a numeric
 * `exitCode`; the kernel's worker bootstrap detects this shape and maps it to the
 * worker's exit code (see `@riftydev/kernel/src/worker-entry.ts`).
 */
export function installNodeProcessShim(
  spec: KernelProcessSpec,
  opts: { readonly installGlobalAlias?: boolean } = {},
): NodeProcess {
  const shim = new NodeProcess(spec);
  const withGlobalAlias = opts.installGlobalAlias ?? true;
  // Non-enumerable so user code can still shadow `process` if it wants.
  Object.defineProperty(globalThis, 'process', {
    value: shim,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  setActiveNodeProcessBootstrap(shim);
  // `global === globalThis` via the single helper (Node's `global` descriptor:
  // writable+enumerable+configurable — NOT a private non-enumerable alias).
  if (withGlobalAlias) installGlobalAlias();
  return shim;
}

/**
 * Pre-entry hook: install the seeded process, then — only for Node workers —
 * the rich extras. A matching node-entry envelope authoritatively selects Node;
 * its guest env remains ordinary data even if it contains the legacy WASI key.
 * Other workers retain the `__RIFTY_WASI_WASM_URL` gate and get NEITHER the
 * Promise.then nextTick patch NOR `globalThis.Buffer` NOR `globalThis.global`
 * (no Node over-implementation where it shouldn't be).
 * Every other kernel worker (.bin / execSync / node-serve / dev-server / owner)
 * is a Node worker and gets them — closing the latent gap where `.bin`/execSync
 * children lacked them.
 * Timers + keepalive stay universal at `kernel-worker-entry.ts` module top-level.
 */
export function installNodeRuntime(
  spec: Pick<WorkerSpawnSpec, 'pid' | 'ppid' | 'env'>,
): void | Promise<void> {
  const launch = readNodeEntryBootstrapIfPresent()?.launch;
  const isNodeEntry = launch !== undefined;
  const isNode = isNodeEntry || spec.env.__RIFTY_WASI_WASM_URL === undefined;
  // ADR-0449 §5: conditions/preloads/import.meta.resolve before any loader exists.
  if (launch !== undefined) {
    installNodeStartupOptions(launch.kind === 'eval' ? [] : (launch.execArgv ?? []));
  }
  const processSpec = readKernelProcessSpec();
  if (processSpec === null || processSpec.pid !== spec.pid || processSpec.ppid !== spec.ppid) {
    throw new Error('installNodeRuntime requires the matching kernel-published process spec');
  }
  const process = installNodeProcessShim(processSpec, { installGlobalAlias: isNode });
  setActiveNodeProcessBootstrap(process, true);
  // A node-entry URL may be a second production bundle. It adopts this process
  // and binds its own manager before guest code; every other entry stays here
  // (ADR-0334).
  if (!isNodeEntry) bindNodeProcessDescendantAuthority(process, globalProcessManager);
  if (isNode) {
    installRealmStackHook();
    patchPromiseForNextTick();
    (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
    installWebGlobals();
    // Node-CJS realm-compat globals (`global`/writable `self`/shared-memory
    // `TextDecoder`) that Rolldown's emnapi pthread worker needs — see
    // `worker-realm-compat.ts`. Node workers only (a WASI guest runs raw WASI,
    // no JS realm-compat); folded here so the host pre-entry hook needs no change.
    installWorkerRealmCompat();
    // Node's `MessagePort#ref` as a counted keepalive handle (ADR-0447): emnapi
    // holds the loop for pending napi async work through it.
    installMessagePortReference();
    // Node's DataCloneError for markAsUncloneable graphs (Fetch instances) on every clone surface.
    installCloneAdmission();
    // Infrastructure workers (workbench owner, TS LSP) never execute guest `node:vm`, so skip
    // eagerly fetching and compiling QuickJS WASM on their boot path.
    const isInfraWorker =
      !isNodeEntry &&
      processSpec.argv[0] === 'rifty' &&
      (processSpec.argv[1] === 'workbench-owner' || processSpec.argv[1] === 'ts-lsp');
    if (!isInfraWorker && resolveVmEngineName() === 'quickjs') {
      return ensureVmEngineReady().then(() => undefined);
    }
  }
}

// Module-load side effect: register the rich gated installer as the kernel's
// pre-entry hook, so importing this BEFORE `@riftydev/kernel/worker-entry` wires
// it up. Hosts that need tree-shake-safe explicit bindings (the playground
// kernel-worker-entry chunk) import `installNodeRuntime` and re-register it.
setKernelPreEntryHook(installNodeRuntime);
