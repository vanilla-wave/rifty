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

type SiteMatcher = (node: SiteNode, reflectShadowed: boolean) => unknown;

/**
 * ADR-0171 §Corrections 2026-12-07: every form that calls or constructs `Function` recognisably at
 * its own site, without following a value. Ordered: the first form whose shape a node has names
 * its site (`Reflect.apply` before the generic `.apply`). Each name has a row in CJS and ESM in
 * parity `modules/function-import-base-across-modules` (conformance `function-routed-forms`). Any
 * other `Function` (alias, stored `bind`, passed value, `(0, Function)`) stays `sharedFunction`.
 */
export const ROUTED_FORMS: readonly (readonly [name: string, site: SiteMatcher])[] = [
  ['Reflect.construct(Function, …)', (n, r) => reflectCall(n, r, 'construct')],
  ['Reflect.apply(Function, …)', (n, r) => reflectCall(n, r, 'apply')],
  ['Function.bind(…).call(…)', (n) => boundObject(memberCall(n, 'call')?.object)],
  ['Function.bind(…).apply(…)', (n) => boundObject(memberCall(n, 'apply')?.object)],
  ['Function.bind(…)(…)', (n) => (n.type === 'CallExpression' ? boundObject(n.callee) : undefined)],
  [
    'new (Function.bind(…))(…)',
    (n) => (n.type === 'NewExpression' ? boundObject(n.callee) : undefined),
  ],
  ['Function.call(…)', (n) => memberCall(n, 'call')?.object],
  ['Function.apply(…)', (n) => memberCall(n, 'apply')?.object],
  ['Function`…`', (n) => (n.type === 'TaggedTemplateExpression' ? n.tag : undefined)],
  ['new Function(…)', (n) => (n.type === 'NewExpression' ? n.callee : undefined)],
  [
    'Function?.(…)',
    (n) => (n.type === 'CallExpression' && n.optional === true ? n.callee : undefined),
  ],
  ['Function(…)', (n) => (n.type === 'CallExpression' ? n.callee : undefined)],
];

/** Renames `node`'s routed `Function` to `helper` (this module's constructor, same length). */
export function routeFunctionConstructSites(
  node: SiteNode,
  isShadowed: (name: string) => boolean,
  helper: string,
  edits: Edit[],
): void {
  if (isShadowed('Function')) return;
  const reflectShadowed = isShadowed('Reflect');
  for (const [, match] of ROUTED_FORMS) {
    const site = match(node, reflectShadowed) as SiteNode | undefined;
    if (site === undefined) continue;
    if (site.type === 'Identifier' && site.name === 'Function') {
      edits.push({ start: site.start, end: site.end, text: helper });
    }
    return;
  }
}

/** `node` is `object.method(…)` (non-computed method): its object. */
function memberCall(node: SiteNode | undefined, method: string): { object: SiteNode } | undefined {
  if (node?.type !== 'CallExpression') return undefined;
  const callee = node.callee as SiteNode;
  if (callee.type !== 'MemberExpression' || callee.computed === true) return undefined;
  if ((callee.property as { name?: unknown }).name !== method) return undefined;
  return { object: callee.object as SiteNode };
}

/** `node` is `X.bind(…)`: `X`. */
function boundObject(node: unknown): unknown {
  return memberCall(node as SiteNode | undefined, 'bind')?.object;
}

function reflectCall(node: SiteNode, reflectShadowed: boolean, method: string): unknown {
  const object = memberCall(node, method)?.object;
  if (reflectShadowed || object?.type !== 'Identifier' || object.name !== 'Reflect')
    return undefined;
  return (node.arguments as unknown[])[0];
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
