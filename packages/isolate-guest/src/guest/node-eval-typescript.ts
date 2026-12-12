/**
 * Isolate-guest replacement for `@riftydev/runtime-js`'s `node-eval-typescript.ts`: keeps the
 * browser TypeScript compiler out of `guest.js`.
 * - In worker mode (`offloadEvalTs`), invalid-JS `-e` pauses before any guest code runs and lets
 *   the worker classify `source` in a dedicated resource-limited isolate off the control thread,
 *   so even 8 MiB guests keep full Node syntax/TS/caret parity without heap pressure.
 * - In classic embedders (`createHostBridge()`), loads minified `eval-ts.js` once via
 *   `takeEvalTsLoader()`. If the embedder omitted `loadEvalTs` (or returned `null`), falls back
 *   to `false`/`null` so ordinary malformed JS (`const x = ;`) still reports Node's `SyntaxError`.
 *   If `loadEvalTs` returns source that fails to evaluate, the failure propagates loudly.
 */
import { takeEvalTsLoader } from './host-bridge.ts';

export interface EvalTsMarker {
  readonly line: number;
  readonly column: number;
  readonly width: number;
}

export interface EvalTsVerdict {
  readonly isTs: boolean;
  readonly pos: number;
  readonly marker: EvalTsMarker | null;
}

interface EvalTsModule {
  requiresTypeScriptEvalContext(
    source: string,
    parsesAsJavaScriptScript: (source: string) => boolean,
  ): boolean;
  nodeEvalConstBindingMarker(source: string, position: number): EvalTsMarker | null;
}

// biome-ignore lint/security/noGlobalEval: evaluates our own host-supplied `eval-ts.js` chunk in classic embedders.
const indirectEval = eval;
const NEEDS_EVAL_TS_ERR = Object.freeze({ __riftyNeedsEvalTs: true });
let offloadEvalTs = false;
let precomputed: EvalTsVerdict | undefined;
let loaded: EvalTsModule | null | undefined;

export function setOffloadEvalTs(enabled: boolean): void {
  offloadEvalTs = enabled;
}

export function setEvalTsVerdict(verdict: EvalTsVerdict): void {
  precomputed = verdict;
}

export function isNeedsEvalTsError(error: unknown): boolean {
  return error === NEEDS_EVAL_TS_ERR;
}

/** Called by `prepareNodeEvalCompiler` only when Acorn rejects `-e` source as invalid JS. */
export function onEvalTsNeeded(): void {
  if (offloadEvalTs && precomputed === undefined) throw NEEDS_EVAL_TS_ERR;
}

function loadEvalTsCompiler(): EvalTsModule | null {
  if (loaded !== undefined) return loaded;
  const loader = takeEvalTsLoader();
  const source = loader?.();
  if (typeof source !== 'string' || source.length === 0) {
    loaded = null;
    return null;
  }
  loaded = indirectEval(`${source};\n__riftyEvalTs`) as EvalTsModule;
  return loaded;
}

export function nodeEvalConstBindingMarker(source: string, position: number): EvalTsMarker | null {
  if (precomputed !== undefined) {
    return precomputed.pos === position ? precomputed.marker : null;
  }
  return loadEvalTsCompiler()?.nodeEvalConstBindingMarker(source, position) ?? null;
}

export function requiresTypeScriptEvalContext(
  source: string,
  parsesAsJavaScriptScript: (source: string) => boolean,
): boolean {
  if (precomputed !== undefined) return precomputed.isTs;
  if (parsesAsJavaScriptScript(source)) return false;
  return (
    loadEvalTsCompiler()?.requiresTypeScriptEvalContext(source, parsesAsJavaScriptScript) ?? false
  );
}
