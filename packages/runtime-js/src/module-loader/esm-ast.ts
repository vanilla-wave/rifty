/**
 * AST-based ESM → async-function-body transformer.
 *
 * Replaces the earlier regex + zone-scanner approach (ADR 0009). acorn parses
 * the source; `esm-declaration-plan.ts` rewrites import/export declarations,
 * `esm-import-references.ts` the references to imported names.
 *
 * The result body, run as the body of an `async () => { ... }`, uses generated
 * helper names chosen per source so user bindings cannot shadow loader plumbing.
 */

import type { Program } from 'acorn';
import { parse as acornParse } from 'acorn';
import { ModuleLoadError } from './errors.ts';
import {
  type EsmAstEdit as Edit,
  type LinkedExports,
  type TransformHelperNames,
  planEsmDeclarations,
} from './esm-declaration-plan.ts';
import { collectImportReferenceRewrites } from './esm-import-references.ts';
import { topLevelAwaitEdits, topLevelAwaitSites } from './esm-tla-sites.ts';

export type {
  LinkedExports,
  LinkedImportBinding,
  LinkedImportRequirement,
  LinkedLocalExport,
  LinkedNamedReexport,
  LinkedNamespaceReexport,
  TransformHelperNames,
} from './esm-declaration-plan.ts';

/**
 * Mangled binding the generated body uses to reach the REAL global `Object`
 * (for `Object.defineProperty`/`Object.keys` in export/re-export codegen). A
 * module may legally `export const Object = …` (opencode's `config/permission.ts`
 * does), shadowing the global and breaking bare `Object.*` in generated code.
 * `esm.ts` binds this name to the real `Object` at FUNCTION scope — outside the
 * user-body arrow, where the module's `const Object` can't reach it. Kept in
 * sync with `esm-job-preparation.ts`, the only consumer. Being a `const` bound before any
 * module code runs, it is also what a write to an import binding assigns
 * (`esm-import-references.ts`).
 */
export const RUNTIME_OBJECT_BINDING = '__riftyObject';

export interface TransformResult {
  /** The rewritten body (no `async () =>` wrapper — caller adds that). */
  readonly body: string;
  /** 1-based body-line -> 1-based pre-rewrite source line. `0` means generated code. */
  readonly lineMap: readonly number[];
  /** Every static import / re-export specifier — preloaded by the caller. */
  readonly staticImports: readonly string[];
  /** True when module evaluation itself can suspend (nested functions excluded). */
  readonly hasTopLevelAwait: boolean;
  /** Static export graph descriptors consumed by the loader's link phase. */
  readonly linkedExports: LinkedExports;
  /** Generator pre-yield declarations: exposes bindings after declaration instantiation. */
  readonly instantiationBody: string;
  /** Exported function/var bindings require the shared generator environment before deps run. */
  readonly needsGeneratorInstantiation: boolean;
  /** Collision-free helper identifiers used by the rewritten body. */
  readonly helpers: TransformHelperNames;
}

function uniqueHelperName(source: string, used: Set<string>, base: string): string {
  let candidate = base;
  let suffix = 0;
  while (used.has(candidate) || source.includes(candidate)) {
    suffix++;
    candidate = `${base}${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

function createHelperNames(source: string): TransformHelperNames {
  const used = new Set<string>();
  return {
    dynamicImport: uniqueHelperName(source, used, '__import'),
    importStatic: uniqueHelperName(source, used, '__importStatic'),
    slots: uniqueHelperName(source, used, '__slots'),
    rebuildExports: uniqueHelperName(source, used, '__rebuildExports'),
    importMeta: uniqueHelperName(source, used, 'import_meta'),
    importMetaUrl: uniqueHelperName(source, used, '__importMetaUrl'),
    metaDirname: uniqueHelperName(source, used, '__metaDirname'),
    metaFilename: uniqueHelperName(source, used, '__metaFilename'),
    metaMain: uniqueHelperName(source, used, '__metaMain'),
    assetPath: uniqueHelperName(source, used, '__assetPath'),
    metaResolve: uniqueHelperName(source, used, '__metaResolve'),
    runtimeObject: uniqueHelperName(source, used, RUNTIME_OBJECT_BINDING),
    topLevelAwait: uniqueHelperName(source, used, '__tla'),
  };
}

/**
 * Transforms an ESM source into an async-function body.
 */
/** `markTopLevelAwaits` false: no site record (a shared realm reports no unsettled entry). */
export function transformEsm(
  source: string,
  id: string,
  markTopLevelAwaits = true,
): TransformResult {
  let program: Program;
  try {
    program = acornParse(source, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      allowAwaitOutsideFunction: true,
      allowHashBang: true,
      allowImportExportEverywhere: false,
      locations: false,
    });
  } catch (err) {
    const msg = (err as Error).message ?? String(err);
    throw new ModuleLoadError(
      'SYNTAX_ERROR',
      id,
      `Failed to parse ESM source for ${id}: ${msg}`,
      id,
    );
  }

  const helpers = createHelperNames(source);
  const generatedNames = new Set(Object.values(helpers));
  const declarationPlan = planEsmDeclarations(program, source, helpers, (base) =>
    uniqueHelperName(source, generatedNames, base),
  );
  const edits = declarationPlan.edits;
  collectImportReferenceRewrites(program, source, declarationPlan.importedBindings, edits, helpers);
  if (declarationPlan.hasTopLevelAwait && markTopLevelAwaits) {
    edits.push(...topLevelAwaitEdits(topLevelAwaitSites(program, source), helpers.topLevelAwait));
  }

  const applied = applyEdits(source, edits);
  const body = `${helpers.rebuildExports}();\n${applied.body}`;
  return {
    body,
    lineMap: [0, ...applied.lineMap],
    staticImports: declarationPlan.staticImports,
    hasTopLevelAwait: declarationPlan.hasTopLevelAwait,
    linkedExports: declarationPlan.linkedExports,
    instantiationBody: declarationPlan.instantiationBody,
    needsGeneratorInstantiation: declarationPlan.needsGeneratorInstantiation,
    helpers,
  };
}

interface AppliedEdits {
  readonly body: string;
  readonly lineMap: readonly number[];
}

function applyEdits(source: string, edits: Edit[]): AppliedEdits {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  // Filter overlaps: keep the outer/earlier one.
  const kept: Edit[] = [];
  let lastEnd = -1;
  for (const e of sorted) {
    if (e.start < lastEnd) continue;
    kept.push(e);
    lastEnd = e.end;
  }
  const lineStarts = lineStartsFor(source);
  let out = '';
  let outputLine = 1;
  const lineMap: number[] = [0];
  let cursor = 0;

  function appendGenerated(text: string): void {
    for (const char of text) {
      if (lineMap[outputLine - 1] === undefined) lineMap[outputLine - 1] = 0;
      out += char;
      if (char === '\n') {
        outputLine += 1;
        lineMap[outputLine - 1] = 0;
      }
    }
  }

  function appendSource(text: string, startOffset: number): void {
    let sourceLine = lineAtOffset(lineStarts, startOffset);
    for (const char of text) {
      if (lineMap[outputLine - 1] === 0 || lineMap[outputLine - 1] === undefined) {
        lineMap[outputLine - 1] = sourceLine;
      }
      out += char;
      if (char === '\n') {
        outputLine += 1;
        sourceLine += 1;
        lineMap[outputLine - 1] = sourceLine;
      }
    }
  }

  for (const e of kept) {
    appendSource(source.slice(cursor, e.start), cursor);
    appendGenerated(e.text);
    cursor = e.end;
  }
  appendSource(source.slice(cursor), cursor);
  return { body: out, lineMap };
}

function lineStartsFor(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function lineAtOffset(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const start = lineStarts[mid] ?? 0;
    if (start <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}
