import { NotImplementedError } from '@riftydev/io';
import type { Edit } from './cjs-source-rewrite.ts';
import { createFunctionImportRouting } from './function-import-routing.ts';

/**
 * ADR-0171 §Corrections 2026-12-07: the `Function` every module of this realm sees (Node: one
 * global). It has no module base: `import()` in source built through it rejects.
 */
export const sharedFunction = createFunctionImportRouting(async () => {
  throw new NotImplementedError(
    'module-loader.function-constructor-passed',
    'import() in source built through a Function constructor that was passed, aliased or reached other than `new Function(…)`/`Function(…)` written in a module: rifty routes import() only from the module whose code names `Function` at the call, so write `new Function(…)` in the module that needs the import',
  );
}, 'a passed Function').Function;

interface SiteNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

/**
 * Renames to `helper` (the module's routed constructor, same length) each `Function` that `node`
 * calls or constructs in place: a call's, `new`'s or tag's callee, `Function.call|apply(…)`,
 * `Function.bind(…)` called or constructed at once, the first argument of
 * `Reflect.construct|apply`. Any other `Function` (a stored `bind`, `Function.valueOf()`) stays
 * `sharedFunction`.
 */
export function routeFunctionConstructSites(
  node: SiteNode,
  isShadowed: (name: string) => boolean,
  helper: string,
  edits: Edit[],
): void {
  if (isShadowed('Function')) return;
  for (const site of constructSites(node, isShadowed('Reflect'))) {
    const s = site as SiteNode | undefined;
    if (s?.type === 'Identifier' && s.name === 'Function') {
      edits.push({ start: s.start, end: s.end, text: helper });
    }
  }
}

function constructSites(node: SiteNode, reflectShadowed: boolean): unknown[] {
  if (node.type === 'TaggedTemplateExpression') return [node.tag];
  if (node.type !== 'NewExpression' && node.type !== 'CallExpression') return [];
  const callee = node.callee as SiteNode | undefined;
  const bound = callee?.type === 'CallExpression' ? memberCall(callee) : undefined;
  if (bound?.method === 'bind') return [bound.object];
  if (node.type === 'NewExpression') return [callee];
  const member = memberCall(node);
  if (!member) return [callee];
  if (member.method === 'call' || member.method === 'apply') return [member.object];
  const isReflectCall =
    !reflectShadowed &&
    (member.object as SiteNode | undefined)?.type === 'Identifier' &&
    (member.object as SiteNode).name === 'Reflect' &&
    (member.method === 'construct' || member.method === 'apply');
  return isReflectCall ? [(node.arguments as unknown[])[0]] : [];
}

/** `object.method(…)` with a non-computed method name. */
function memberCall(call: SiteNode): { object: unknown; method: unknown } | undefined {
  const callee = call.callee as SiteNode | undefined;
  if (callee?.type !== 'MemberExpression' || callee.computed === true) return undefined;
  return { object: callee.object, method: (callee.property as { name?: unknown }).name };
}

export interface FunctionRoutingFlags {
  readonly hasDerivedHostFunctionConstructor: boolean;
  readonly hasFunctionEvalText: boolean;
  readonly hasWithDynamicFunctionScope: boolean;
  readonly hasRoutedFunctionReference: boolean;
  readonly hasCalledGlobalRead: boolean;
  readonly hasEvalCall: boolean;
  readonly hasGlobalFunctionWrite: boolean;
  readonly hasGlobalFunctionRead: boolean;
}

/** The load-time Function-routing ceilings of a CJS or ESM module, in this order. */
export function assertNoFunctionRoutingCeiling(
  format: 'CJS' | 'ESM',
  id: string,
  ctx: FunctionRoutingFlags,
): void {
  const kind = format === 'CJS' ? 'cjs' : 'esm';
  if (ctx.hasDerivedHostFunctionConstructor) {
    throw new NotImplementedError(
      'module-loader.function-constructor-derived-host',
      `${format} module ${id} compiles import()-bearing source through a derived host Function constructor; rifty cannot route that constructor without mutating the host Function prototype, so this module is an explicit ceiling`,
    );
  }
  if (
    ctx.hasFunctionEvalText ||
    (ctx.hasWithDynamicFunctionScope && ctx.hasRoutedFunctionReference) ||
    (ctx.hasCalledGlobalRead && (ctx.hasWithDynamicFunctionScope || ctx.hasEvalCall))
  ) {
    throw new NotImplementedError(
      `module-loader.${kind}-dynamic-function-scope`,
      `${format} module ${id} contains literal eval Function/import text or combines routed Function or a called computed global read with with/eval dynamic scope; rifty cannot statically preserve Node's dynamic binding semantics, so this module is an explicit ceiling`,
    );
  }
  if (ctx.hasGlobalFunctionWrite) {
    const writes =
      format === 'CJS'
        ? 'assigns the global Function binding'
        : 'writes the Function binding/global property';
    throw new NotImplementedError(
      `module-loader.${kind}-global-function-assignment`,
      `${format} module ${id} ${writes}; rifty cannot emulate that without mutating the host constructor, so this module is an explicit ceiling`,
    );
  }
  if (ctx.hasGlobalFunctionRead) {
    throw new NotImplementedError(
      `module-loader.${kind}-global-function-assignment`,
      `${format} module ${id} reads the global Function property (\`globalThis.Function\` or an alias); a module's \`Function\` is rifty's routed value, not the host constructor (ADR-0171), so this module is an explicit ceiling`,
    );
  }
}
