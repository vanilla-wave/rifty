/**
 * Narrow site-pinned exemptions for `tools/checks/es-floor.mjs` (ADR-0469):
 * each entry binds an existing expression to its exact package/version/bundle/site,
 * without admitting unrelated rifty product code, version bumps, or duplicate call sites.
 */

// Exact own-method calls in the currently shipped Monaco version; maps bind minified receivers.
const MONACO_WITH_CALLS = {
  'editor/common/core/position.js': [
    'this.with(this.lineNumber + deltaLineNumber, this.column + deltaColumn)',
  ],
  'editor/common/cursor/cursorDeleteOperations.js': ['position.with(undefined, idx + 1)'],
  'editor/contrib/inlayHints/browser/inlayHintsController.js': ['obj.item.with({ anchor })'],
  'editor/contrib/inlineCompletions/browser/model/provideInlineCompletions.js': [
    'position.with(undefined, maxColumn)',
  ],
  'editor/contrib/suggest/browser/suggestWidgetDetails.js': [
    'maxSizeTop.with(undefined, anchorBox.top + anchorBox.height - info.borderHeight - info.verticalPadding)',
    'defaultMinSize.with(Math.min(width, defaultMinSize.width))',
    'defaultMinSize.with(maxSizeBottom.width)',
  ],
  'editor/contrib/suggest/browser/suggestWidget.js': ['dim.with(undefined, minPersistedHeight)'],
};

// Exact post-floor call in shipped @earendil-works/pi-ai@1.6.0
// (backlog: playground/pi-ai-abortsignal-any-chromium108).
const PI_AI_ABORT_ANY = {
  bundle: /^apps\/playground\/dist\/assets\/AiChatPanel-[^/]+\.js$/u,
  source:
    /(?:^|\/)@earendil-works\+pi-ai@1\.6\.0(?:_|\/)[^/]*\/node_modules\/@earendil-works\/pi-ai\/dist\/models\.js$/u,
  sourceNoPeers:
    /(?:^|\/)@earendil-works\+pi-ai@1\.6\.0\/node_modules\/@earendil-works\/pi-ai\/dist\/models\.js$/u,
  lineNumber: 190,
  call: 'AbortSignal.any([callerSignal, controller.signal])',
};

const QUICKJS_BUNDLE_INPUT =
  /(?:^|\/)quickjs-emscripten-core@0\.32\.0(?:_[^/]*)?\/node_modules\/quickjs-emscripten-core\/dist\/chunk-V2S4ZYJR\.mjs$/u;
// esbuild chains quickjs-emscripten-core@0.32.0's upstream sourcemap to its exact TypeScript sources.
const QUICKJS_LIFETIME_SOURCE =
  /(?:^|\/)quickjs-emscripten-core@0\.32\.0(?:_[^/]*)?\/node_modules\/quickjs-emscripten-core\/src\/lifetime\.ts$/u;
const QUICKJS_CONTEXT_SOURCE =
  /(?:^|\/)quickjs-emscripten-core@0\.32\.0(?:_[^/]*)?\/node_modules\/quickjs-emscripten-core\/src\/context\.ts$/u;
// Playground workers come from the shared esbuild splitting graph (`chunk-*.js`), so
// QuickJS's Symbol.dispose sites live in a single shared chunk rather than 4 per-worker bundles.
const QUICKJS_PLAYGROUND_BUNDLE = /^apps\/playground\/dist\/assets\/chunk-[^/]+\.js$/u;
const WORKBENCH_ASSET_BUNDLE = /^packages\/workbench\/dist\/assets\/[^/]+\.js$/u;

const NODE_PRIMORDIALS_INPUT = 'packages/io/src/primordials/node-primordials.ts';
const NODE_PRIMORDIALS_SEEDS = new Map([
  ['Symbol.dispose', ['dispose', 'SymbolDispose']],
  ['Symbol.asyncDispose', ['asyncDispose', 'SymbolAsyncDispose']],
  ['Promise.withResolvers', ['withResolvers', 'PromiseWithResolvers']],
]);

const SYMBOL_DISPOSE_POLYFILL_INPUT = 'packages/runtime-js/src/internal/symbol-dispose-polyfill.ts';
const SYMBOL_DISPOSE_POLYFILL_KEYS = new Map([
  ['Symbol.dispose', 'dispose'],
  ['Symbol.asyncDispose', 'asyncDispose'],
]);

export function isMonacoOwnWith(origin) {
  const path = origin?.source.split('monaco-editor@0.52.2/node_modules/monaco-editor/esm/vs/')[1];
  const calls = MONACO_WITH_CALLS[path];
  return Boolean(calls?.some((call) => origin.line?.slice(origin.column).startsWith(call)));
}

export function isPiAiAbortAny(file, origin, seen) {
  if (!origin || !PI_AI_ABORT_ANY.bundle.test(file)) return false;
  const sourceMatches =
    PI_AI_ABORT_ANY.source.test(origin.source) || PI_AI_ABORT_ANY.sourceNoPeers.test(origin.source);
  if (
    !sourceMatches ||
    origin.lineNumber !== PI_AI_ABORT_ANY.lineNumber ||
    !origin.line?.slice(origin.column).startsWith(PI_AI_ABORT_ANY.call)
  )
    return false;
  if (seen.has('pi-ai:abort-any')) return false;
  seen.add('pi-ai:abort-any');
  return true;
}

// Exact Symbol.dispose sites in shipped quickjs-emscripten-core@0.32.0:
// UsingDisposable, SymbolDispose fallback, and ContextMemory
// (backlog: runtime-js/quickjs-emscripten-symbol-dispose-chromium108).
export function isQuickJsDispose(
  node,
  { file, origin, inputs, seen, parents, memberName, propertyName, stringValue },
) {
  const hasWorkbenchInput =
    origin === null &&
    WORKBENCH_ASSET_BUNDLE.test(file) &&
    Boolean(inputs?.some((entry) => QUICKJS_BUNDLE_INPUT.test(entry)));
  const isPlaygroundChunk = origin !== null && QUICKJS_PLAYGROUND_BUNDLE.test(file);
  const matchesSiteOrigin = (site) => {
    if (hasWorkbenchInput) return true;
    if (!isPlaygroundChunk) return false;
    return site === 'quickjs:context-memory'
      ? QUICKJS_CONTEXT_SOURCE.test(origin.source)
      : QUICKJS_LIFETIME_SOURCE.test(origin.source);
  };
  if (!hasWorkbenchInput && !isPlaygroundChunk) return false;

  const claim = (site) => {
    if (!matchesSiteOrigin(site) || seen.has(site)) return false;
    seen.add(site);
    return true;
  };
  const isFallback = (expr) =>
    expr?.type === 'LogicalExpression' &&
    expr.operator === '??' &&
    memberName(expr.left) === 'Symbol.dispose' &&
    expr.right?.type === 'CallExpression' &&
    memberName(expr.right.callee) === 'Symbol.for' &&
    expr.right.arguments.length === 1 &&
    stringValue(expr.right.arguments[0]) === 'Symbol.dispose';
  const parent = parents.get(node);
  if (isFallback(parent) && parent.left === node) return claim('quickjs:fallback');
  if (parent?.type !== 'MethodDefinition' || !parent.computed || parent.key !== node) return false;
  const body = parent.value?.body?.body;
  if (
    parent.value?.type !== 'FunctionExpression' ||
    parent.value.params.length !== 0 ||
    body?.length !== 1 ||
    body[0].type !== 'ReturnStatement' ||
    body[0].argument?.type !== 'CallExpression' ||
    body[0].argument.arguments.length !== 0 ||
    body[0].argument.callee?.type !== 'MemberExpression' ||
    body[0].argument.callee.object?.type !== 'ThisExpression' ||
    propertyName(body[0].argument.callee) !== 'dispose'
  )
    return false;
  const classBody = parents.get(parent);
  if (classBody?.type !== 'ClassBody') return false;
  if (
    classBody.body.some(
      (m) =>
        m.type === 'MethodDefinition' &&
        !m.computed &&
        propertyName({ property: m.key }) === 'consumeJSCharPointer',
    )
  )
    return claim('quickjs:context-memory');
  if (classBody.body.length !== 1) return false;
  const decl = parents.get(parents.get(classBody));
  const varDecl = decl?.type === 'VariableDeclarator' ? parents.get(decl) : null;
  if (varDecl?.type !== 'VariableDeclaration') return false;
  const nextDeclarator = varDecl.declarations[varDecl.declarations.indexOf(decl) + 1];
  if (isFallback(nextDeclarator?.init)) return claim('quickjs:using-disposable');
  const container = parents.get(varDecl);
  const list = container?.body;
  const nextStmt = Array.isArray(list) ? list[list.indexOf(varDecl) + 1] : null;
  if (
    nextStmt?.type === 'VariableDeclaration' &&
    nextStmt.declarations.some((d) => isFallback(d.init))
  )
    return claim('quickjs:using-disposable');
  return false;
}

function isNodePrimordialsOrigin(file, origin, inputs) {
  if (origin) {
    if (
      origin.source.endsWith(`/${NODE_PRIMORDIALS_INPUT}`) ||
      origin.source === NODE_PRIMORDIALS_INPUT
    )
      return true;
    return (
      file.startsWith('packages/io/dist/') &&
      origin.source.endsWith('/src/primordials/node-primordials.ts')
    );
  }
  if (file === NODE_PRIMORDIALS_INPUT) return true;
  return WORKBENCH_ASSET_BUNDLE.test(file) && Boolean(inputs?.includes(NODE_PRIMORDIALS_INPUT));
}

// Exact load-time floor seed site in `packages/io/src/primordials/node-primordials.ts`.
export function isNodePrimordialsSeed(
  node,
  intrinsic,
  kind,
  { file, origin, inputs, seen, parents, stringValue },
) {
  const spec = NODE_PRIMORDIALS_SEEDS.get(intrinsic);
  if (!spec || !isNodePrimordialsOrigin(file, origin, inputs)) return false;
  const [expectedKey, expectedPrimordial] = spec;
  const call = kind === 'call' ? node : parents.get(node);
  if (call?.type !== 'CallExpression' || call.arguments.length !== 6) return false;
  if (kind === 'member' && call.arguments[4] !== node) return false;
  if (
    stringValue(call.arguments[1]) !== expectedKey ||
    stringValue(call.arguments[2]) !== expectedPrimordial
  )
    return false;
  const slot = `node-primordials:${kind}:${intrinsic}`;
  if (seen.has(slot)) return false;
  seen.add(slot);
  return true;
}

function isSymbolDisposePolyfillOrigin(file, origin, inputs) {
  if (origin) {
    if (
      origin.source.endsWith(`/${SYMBOL_DISPOSE_POLYFILL_INPUT}`) ||
      origin.source === SYMBOL_DISPOSE_POLYFILL_INPUT
    )
      return true;
    return (
      file.startsWith('packages/runtime-js/dist/') &&
      origin.source.endsWith('/src/internal/symbol-dispose-polyfill.ts')
    );
  }
  if (file === SYMBOL_DISPOSE_POLYFILL_INPUT) return true;
  return (
    WORKBENCH_ASSET_BUNDLE.test(file) && Boolean(inputs?.includes(SYMBOL_DISPOSE_POLYFILL_INPUT))
  );
}

// Exact guest-realm Symbol.dispose / Symbol.asyncDispose define site in
// `packages/runtime-js/src/internal/symbol-dispose-polyfill.ts` (Node v20.19 rule).
export function isSymbolDisposePolyfillInstall(
  node,
  intrinsic,
  { file, origin, inputs, seen, memberName, propertyName, stringValue },
) {
  const expectedKey = SYMBOL_DISPOSE_POLYFILL_KEYS.get(intrinsic);
  if (!expectedKey || !isSymbolDisposePolyfillOrigin(file, origin, inputs)) return false;
  if (node?.type !== 'CallExpression' || node.arguments.length !== 3) return false;
  if (memberName(node.arguments[0]) !== 'Symbol') return false;
  if (stringValue(node.arguments[1]) !== expectedKey) return false;
  const descriptor = node.arguments[2];
  if (descriptor?.type !== 'ObjectExpression') return false;
  // esbuild renames the primordials binding and spells false as !1.
  const owner = node.callee.object;
  if (owner?.type !== 'Identifier' || propertyName(node.callee) !== 'ObjectDefineProperty')
    return false;
  const props = descriptor.properties;
  if (
    props.length !== 5 ||
    props.some((p) => p.type !== 'Property' || p.computed || p.kind !== 'init')
  )
    return false;
  const fields = new Map(props.map((p) => [propertyName({ property: p.key }), p.value]));
  const proto = fields.get('__proto__');
  if (proto?.type !== 'Literal' || proto.value !== null) return false;
  const key = expectedKey === 'dispose' ? 'SymbolDispose' : 'SymbolAsyncDispose';
  if (memberName(fields.get('value')) !== `${owner.name}.${key}`) return false;
  for (const flag of ['writable', 'enumerable', 'configurable']) {
    const v = fields.get(flag);
    if (v?.type === 'Literal' && v.value === false) continue;
    if (v?.type !== 'UnaryExpression' || v.operator !== '!' || v.argument.value !== 1) return false;
  }
  const slot = `symbol-dispose-polyfill:${intrinsic}`;
  if (seen.has(slot)) return false;
  seen.add(slot);
  return true;
}

/** Narrowly pinned rifty-owned floor sites: `node-primordials.ts` seed and `symbol-dispose-polyfill.ts` install. */
export function isRiftyFloorSite(node, intrinsic, kind, ctx) {
  return (
    isNodePrimordialsSeed(node, intrinsic, kind, ctx) ||
    (kind === 'call' && isSymbolDisposePolyfillInstall(node, intrinsic, ctx))
  );
}
