/**
 * Narrow third-party exemptions for `tools/checks/es-floor.mjs` (ADR-0469):
 * each entry binds an existing third-party expression to its exact version/origin or AST shape,
 * without admitting rifty product code or new third-party call sites.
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
  pkg: '@earendil-works+pi-ai@1.6.0',
  file: 'node_modules/@earendil-works/pi-ai/dist/models.js',
  call: 'AbortSignal.any([callerSignal, controller.signal])',
};

export function isMonacoOwnWith(origin) {
  const path = origin?.source.split('monaco-editor@0.52.2/node_modules/monaco-editor/esm/vs/')[1];
  const calls = MONACO_WITH_CALLS[path];
  return Boolean(calls?.some((call) => origin.line?.slice(origin.column).startsWith(call)));
}

export function isPiAiAbortAny(origin) {
  return Boolean(
    origin?.source.includes(PI_AI_ABORT_ANY.pkg) &&
      origin.source.endsWith(`/${PI_AI_ABORT_ANY.file}`) &&
      origin.line?.slice(origin.column).startsWith(PI_AI_ABORT_ANY.call),
  );
}

// Exact Symbol.dispose sites in shipped quickjs-emscripten-core@0.32.0 (workbench assets ship no
// source map; backlog: runtime-js/quickjs-emscripten-symbol-dispose-chromium108).
export function isQuickJsDispose(node, { parents, memberName, propertyName, stringValue }) {
  const isFallback = (expr) =>
    expr?.type === 'LogicalExpression' &&
    expr.operator === '??' &&
    memberName(expr.left) === 'Symbol.dispose' &&
    expr.right?.type === 'CallExpression' &&
    memberName(expr.right.callee) === 'Symbol.for' &&
    expr.right.arguments.length === 1 &&
    stringValue(expr.right.arguments[0]) === 'Symbol.dispose';
  const parent = parents.get(node);
  if (isFallback(parent) && parent.left === node) return true;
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
    return true;
  if (classBody.body.length !== 1) return false;
  const decl = parents.get(parents.get(classBody));
  const varDecl = decl?.type === 'VariableDeclarator' ? parents.get(decl) : null;
  if (varDecl?.type !== 'VariableDeclaration') return false;
  const nextDeclarator = varDecl.declarations[varDecl.declarations.indexOf(decl) + 1];
  if (isFallback(nextDeclarator?.init)) return true;
  const container = parents.get(varDecl);
  const list = container?.body;
  const nextStmt = Array.isArray(list) ? list[list.indexOf(varDecl) + 1] : null;
  return (
    nextStmt?.type === 'VariableDeclaration' &&
    nextStmt.declarations.some((d) => isFallback(d.init))
  );
}
