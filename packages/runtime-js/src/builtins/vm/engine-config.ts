/**
 * `vm` engine selector. Precedence: explicit override > `__RIFTY_VM_ENGINE`
 * (process.env then globalThis) > default. Default is `quickjs` (the real-realm
 * engine) since ADR-0142; ADR-0383 selects rewrite for the no-COI toolchain realm.
 *
 * PROCESS-GLOBAL by design (ADR-0142 §1): the engine is re-resolved per op from this
 * process-level state (set once at boot via the `vmEngine` host option / env), NOT
 * bound per-context — a ContextObject carries no engine identity. Flipping the
 * selection mid-process between a context's createContext and its runs is therefore
 * unsupported (the run would silently re-contextify under the other engine).
 */

import { resolveVmEngineName, setVmEngineOverride } from './engine-override.ts';
import { getRegisteredQuickjsEngine, registerQuickjsEngine } from './quickjs-env.ts';
import { rewriteEngine } from './rewrite-engine.ts';
import type { CompiledScript, VmEngine } from './types.ts';

export { registerQuickjsEngine, resolveVmEngineName, setVmEngineOverride };

function unpreloadedQuickjsError(): Error {
  return new Error(
    'QuickJS vm engine not preloaded. Call await ensureVmEngineReady() at boot ' +
      '(joined to the worker boot promise) before any synchronous vm.* sandbox call.',
  );
}

/** Placeholder used only when `quickjs` is selected before `ensureVmEngineReady()` loads the engine chunk. */
const unpreloadedQuickjsEngine: VmEngine = {
  name: 'quickjs',
  initContext() {
    throw unpreloadedQuickjsError();
  },
  runInContext() {
    throw unpreloadedQuickjsError();
  },
  compile(code: string, filename?: string): CompiledScript {
    return { code, filename };
  },
  runCompiled() {
    throw unpreloadedQuickjsError();
  },
  disposeContext() {},
};

export function selectEngine(): VmEngine {
  return resolveVmEngineName() === 'quickjs'
    ? (getRegisteredQuickjsEngine() ?? unpreloadedQuickjsEngine)
    : rewriteEngine;
}
