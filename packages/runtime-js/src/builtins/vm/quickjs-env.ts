import type { QuickJSWASMModule } from 'quickjs-emscripten-core';
import { readRuntimeGlobal } from '../../internal/worker-globals.ts';
import type { VmEngine } from './types.ts';

let registeredQuickjsEngine: VmEngine | null = null;

export function registerQuickjsEngine(engine: VmEngine): void {
  registeredQuickjsEngine = engine;
}

export function getRegisteredQuickjsEngine(): VmEngine | null {
  return registeredQuickjsEngine;
}

/** Bootstrap-global key carrying the QuickJS `.wasm` URL (kept free of QuickJS/emscripten imports). */
export const QUICKJS_WASM_URL_ENV = '__RIFTY_QUICKJS_WASM_URL' as const;

function isNativeNodeRuntime(): boolean {
  const g = globalThis as {
    readonly window?: unknown;
    readonly WorkerGlobalScope?: unknown;
    readonly importScripts?: unknown;
  };
  if (
    typeof g.window !== 'undefined' ||
    typeof g.WorkerGlobalScope !== 'undefined' ||
    typeof g.importScripts === 'function'
  ) {
    return false;
  }
  if (typeof process === 'undefined') return false;
  const versions = (process as { versions?: Record<string, string | undefined> }).versions;
  return typeof versions?.node === 'string';
}

// Host artifact provenance is captured at static module load, before installNodeRuntime
// replaces `process` and parity Workers publish browser-compatible globals.
export const nativeNodeArtifactResolution = isNativeNodeRuntime();

/**
 * The preloaded {@link QuickJSWASMModule}, synchronously. Throws if
 * `ensureVmEngineReady()` has not yet resolved — the membrane must preload
 * at boot, not lazily inside a sync sandbox call.
 */
export function getQuickJsModuleSync(): QuickJSWASMModule {
  const moduleSync = readRuntimeGlobal('quickjsModuleSync');
  if (moduleSync === null) {
    throw new Error(
      'QuickJS vm engine not preloaded. Call await ensureVmEngineReady() at boot ' +
        '(joined to the worker boot promise) before any synchronous vm.* sandbox call.',
    );
  }
  return moduleSync;
}
