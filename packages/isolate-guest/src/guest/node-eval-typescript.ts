/**
 * Isolate-guest replacement for `@riftydev/runtime-js`'s `node-eval-typescript.ts`: keeps the
 * 5.3 MB browser TypeScript compiler out of `guest.js` by loading the separate `eval-ts.js` chunk
 * on demand (only when Acorn rejects `node -e` source as invalid JS) and executing the real
 * `node-eval-typescript.ts` inside this guest's own resource-limited isolate.
 */
import { NotImplementedError } from '@riftydev/io/errors';
import { bridge, clearEvalTsLoader } from './host-bridge.ts';

interface EvalTsModule {
  requiresTypeScriptEvalContext(
    source: string,
    parsesAsJavaScriptScript: (source: string) => boolean,
  ): boolean;
  nodeEvalConstBindingMarker(
    source: string,
    position: number,
  ): { readonly line: number; readonly column: number; readonly width: number } | null;
}

const FunctionCtor = Function;
let loaded: EvalTsModule | null | undefined;

function loadEvalTsCompiler(): EvalTsModule | null {
  if (loaded !== undefined) return loaded;
  const loader = bridge.loadEvalTs;
  clearEvalTsLoader();
  const source = loader?.();
  if (typeof source !== 'string' || source.length === 0) {
    loaded = null;
    return null;
  }
  loaded = new FunctionCtor(`${source};\nreturn __riftyEvalTs;`)() as EvalTsModule;
  return loaded;
}

export function nodeEvalConstBindingMarker(
  source: string,
  position: number,
): { readonly line: number; readonly column: number; readonly width: number } | null {
  return loadEvalTsCompiler()?.nodeEvalConstBindingMarker(source, position) ?? null;
}

export function requiresTypeScriptEvalContext(
  source: string,
  parsesAsJavaScriptScript: (source: string) => boolean,
): boolean {
  if (parsesAsJavaScriptScript(source)) return false;
  const compiler = loadEvalTsCompiler();
  if (compiler === null) {
    throw new NotImplementedError('runtime-js.node-eval-typescript-context');
  }
  return compiler.requiresTypeScriptEvalContext(source, parsesAsJavaScriptScript);
}
