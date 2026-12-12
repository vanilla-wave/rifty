import { parse as acornParse } from 'acorn';

/**
 * Optional realm-local cache for pre-classified & pre-rewritten CJS sources of immutable template
 * files (isolate-host worker cache). Consulted only for untouched template files — and transform
 * reuse requires `defaultJsExtension` compiling the exact resolved source string (`===`), so direct
 * `module._compile(...)`, monkey-patched `_compile` hooks, and modified files always run full in-realm checks.
 */
export interface CachedCjsTransform {
  readonly kind: 'cjs' | 'esm';
  /** Rewritten source when modified; omitted when the transform left the source identical. */
  readonly source?: string;
  readonly dynamicImportHelperName?: string;
  readonly functionHelperName?: string;
  readonly globalKeyHelperName?: string;
  /** True when the worker already validated `source` as a standalone CJS function body. */
  readonly validated?: boolean;
}

export type CjsTemplateCacheLookup = (
  filename: string,
  scopeType: string | undefined,
) => CachedCjsTransform | undefined;

let lookup: CjsTemplateCacheLookup | undefined;
let trustedFilename: string | undefined;
let trustedSource: string | undefined;
let trustedCached: CachedCjsTransform | undefined;

/** Install (or clear) the immutable-template CJS classification + transform lookup for this realm. */
export function setCjsTemplateCache(fn: CjsTemplateCacheLookup | undefined): void {
  lookup = fn;
}

/** Look up cached classification + CJS transform for an unmodified template JS file. */
export function lookupTemplateJsEntry(
  filename: string,
  scopeType: string | undefined,
): CachedCjsTransform | undefined {
  return lookup?.(filename, scopeType);
}

export interface TrustedCjsFrame {
  readonly filename: string | undefined;
  readonly source: string | undefined;
  readonly cached: CachedCjsTransform | undefined;
}

/** Push `(filename, source, cached)` inline without adding a JS call frame to guest stacks. */
export function pushTrustedCjsSource(
  filename: string,
  source: string,
  cached: CachedCjsTransform | undefined,
): TrustedCjsFrame {
  const prev: TrustedCjsFrame = {
    filename: trustedFilename,
    source: trustedSource,
    cached: trustedCached,
  };
  trustedFilename = filename;
  trustedSource = source;
  trustedCached = cached;
  return prev;
}

export function popTrustedCjsSource(prev: TrustedCjsFrame): void {
  trustedFilename = prev.filename;
  trustedSource = prev.source;
  trustedCached = prev.cached;
}

const objectHasOwnPrimordial = Object.hasOwn;

export function lookupCjsTemplateCache(
  filename: string,
  sourceText: string,
): CachedCjsTransform | undefined {
  if (lookup === undefined || filename !== trustedFilename || sourceText !== trustedSource) {
    return undefined;
  }
  return trustedCached;
}

/** Safe own-property read for `CachedCjsTransform.source` (immune to `Object.prototype.source`). */
export function cachedTransformSource(hit: CachedCjsTransform): string | undefined {
  return objectHasOwnPrimordial(hit, 'source') && typeof hit.source === 'string'
    ? hit.source
    : undefined;
}

/** True iff `cached` is an actual worker cache hit with its own validated flag and source. */
export function isValidatedWorkerTransform(
  cached: CachedCjsTransform | null | undefined,
  cachedSource: string | undefined,
): boolean {
  return (
    cached !== null &&
    cached !== undefined &&
    cached.kind === 'cjs' &&
    cachedSource !== undefined &&
    objectHasOwnPrimordial(cached, 'validated') &&
    cached.validated === true
  );
}

/** True iff `source` parses as a single CJS wrapper FunctionExpression (no brace escape, no V8 compile). */
export function isIsolatedCjsBody(source: string): boolean {
  try {
    const program = acornParse(
      `(function (exports, require, module, __filename, __dirname) {\n${source}\n});`,
      { ecmaVersion: 'latest', sourceType: 'script' },
    );
    return (
      program.body.length === 1 &&
      program.body[0]?.type === 'ExpressionStatement' &&
      (program.body[0] as { expression?: { type?: string } }).expression?.type ===
        'FunctionExpression'
    );
  } catch {
    return false;
  }
}
