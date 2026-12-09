/**
 * References to imported names in an ES module body (ADR-0009): each identifier that resolves to
 * an import binding is rewritten to its namespace access, each write to one throws Node's
 * `TypeError`. Also `import.meta` and `import(…)` → their generated helpers.
 *
 * Resolution follows ECMA-262 for module (strict) code, tracking only the names a module
 * imports — an import binding lives in the module scope, so any declaration of its name in an
 * inner scope shadows it there:
 * - FunctionDeclarationInstantiation: a function expression's own name; the parameter scope
 *   (every BoundNames of FormalParameters, so a default reading a later parameter meets its TDZ,
 *   not the import); the body's VarDeclaredNames (`var` at any statement depth, nested functions
 *   excluded) and LexicallyDeclaredNames, after the parameter expressions (§10.2.11 steps 27-28:
 *   a separate var environment when parameters have expressions).
 * - ClassStaticBlockDefinitionEvaluation: the same var/lexical names for a static block.
 * - BlockDeclarationInstantiation (blocks, `switch` case blocks): let/const/class and, strict code
 *   having no Annex B.3.3, function declarations stay in their block.
 * - ForStatement / ForIn/OfHeadEvaluation: let/const heads scope test, update and body; a
 *   for-in/of head's expression sees its bindings in TDZ.
 * - CatchClauseEvaluation: the parameter's names, then the block.
 * - ClassDefinitionEvaluation: the class name in heritage and body.
 * Module-scope declarations of an imported name are early errors (acorn rejects them).
 */
import type {
  Function as AcornFunction,
  ArrayPattern,
  AssignmentExpression,
  CatchClause,
  ClassDeclaration,
  ClassExpression,
  ForInStatement,
  ForOfStatement,
  ForStatement,
  Identifier,
  ImportExpression,
  MemberExpression,
  MetaProperty,
  ObjectPattern,
  Pattern,
  Program,
  Property,
  SwitchStatement,
  UpdateExpression,
  VariableDeclaration,
} from 'acorn';
import { rewriteDirectEvalImportArgument } from './direct-eval-import.ts';
import {
  type EsmAstEdit as Edit,
  type EsmImportBinding as ImportBinding,
  type TransformHelperNames,
  renderImportBinding,
} from './esm-declaration-plan.ts';

interface AnyNode {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [k: string]: unknown;
}

interface Ctx {
  readonly source: string;
  readonly imports: ReadonlyMap<string, ImportBinding>;
  readonly edits: Edit[];
  readonly helpers: TransformHelperNames;
  /** Inner scopes binding an imported name, innermost last (module scope: the imports). */
  readonly scopes: Set<string>[];
  /** Spans of declaration edits: no reference rewrite inside them. Sorted by start. */
  readonly forbiddenSpans: Array<readonly [number, number]>;
  /**
   * Starts of expression statements in a statement list: a rewrite there starting with `(` would
   * continue a previous line that has no `;` (ASI), so it gets one.
   */
  readonly listStatementStarts: Set<number>;
}

/**
 * Collects the rewrites of `program` into `edits` (which already hold the declaration edits). A
 * write target is the generated `const` (`helpers.runtimeObject`, bound before any module code
 * runs): assigning it throws the engine's own `TypeError: Assignment to constant variable.` in the
 * same frame, after the right-hand side, as Node's write to an import binding does.
 */
export function collectImportReferenceRewrites(
  program: Program,
  source: string,
  imports: ReadonlyMap<string, ImportBinding>,
  edits: Edit[],
  helpers: TransformHelperNames,
): void {
  const forbiddenSpans: Array<readonly [number, number]> = edits.map((e) => [e.start, e.end]);
  forbiddenSpans.sort((a, b) => a[0] - b[0]);
  walk(program, {
    source,
    imports,
    edits,
    helpers,
    scopes: [],
    forbiddenSpans,
    listStatementStarts: new Set(),
  });
}

// --- scopes ---------------------------------------------------------------------------------

/** Pushes a scope with the imported ones of `names`; false (nothing pushed) when none is. */
function enter(ctx: Ctx, names: readonly string[]): boolean {
  let scope: Set<string> | undefined;
  for (const name of names) {
    if (!ctx.imports.has(name)) continue;
    scope ??= new Set();
    scope.add(name);
  }
  if (!scope) return false;
  ctx.scopes.push(scope);
  return true;
}

function leave(ctx: Ctx, entered: boolean): void {
  if (entered) ctx.scopes.pop();
}

/** The import binding `name` resolves to here, or undefined when a local binding shadows it. */
function importAt(ctx: Ctx, name: string): ImportBinding | undefined {
  const binding = ctx.imports.get(name);
  if (!binding) return undefined;
  for (const scope of ctx.scopes) if (scope.has(name)) return undefined;
  return binding;
}

function patternNames(pattern: Pattern, out: string[]): void {
  switch (pattern.type) {
    case 'Identifier':
      out.push(pattern.name);
      return;
    case 'ObjectPattern':
      for (const p of pattern.properties) patternNames(p.type === 'RestElement' ? p : p.value, out);
      return;
    case 'ArrayPattern':
      for (const el of pattern.elements) if (el) patternNames(el, out);
      return;
    case 'RestElement':
      patternNames(pattern.argument, out);
      return;
    case 'AssignmentPattern':
      patternNames(pattern.left, out);
      return;
    default:
      return;
  }
}

function declarationNames(decl: VariableDeclaration, out: string[]): void {
  for (const d of decl.declarations) patternNames(d.id, out);
}

/** LexicallyDeclaredNames of a statement list (strict: function declarations included). */
function lexicalNames(list: readonly AnyNode[], out: string[]): string[] {
  for (const stmt of list) {
    if (stmt.type === 'VariableDeclaration') {
      const decl = stmt as unknown as VariableDeclaration;
      if (decl.kind !== 'var') declarationNames(decl, out);
    } else if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
      const id = (stmt as unknown as { id: Identifier | null }).id;
      if (id) out.push(id.name);
    }
  }
  return out;
}

/** VarDeclaredNames of a statement: `var` at any statement depth, nested functions excluded. */
function varNames(stmt: AnyNode | null | undefined, out: string[]): void {
  if (!stmt) return;
  const n = stmt as AnyNode & Record<string, AnyNode | AnyNode[] | null>;
  switch (stmt.type) {
    case 'VariableDeclaration':
      if ((stmt as unknown as VariableDeclaration).kind === 'var')
        declarationNames(stmt as unknown as VariableDeclaration, out);
      return;
    case 'BlockStatement':
      for (const s of n.body as AnyNode[]) varNames(s, out);
      return;
    case 'IfStatement':
      varNames(n.consequent as AnyNode, out);
      varNames(n.alternate as AnyNode | null, out);
      return;
    case 'ForStatement':
      varNames(n.init as AnyNode | null, out);
      varNames(n.body as AnyNode, out);
      return;
    case 'ForInStatement':
    case 'ForOfStatement':
      varNames(n.left as AnyNode, out);
      varNames(n.body as AnyNode, out);
      return;
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'LabeledStatement':
      varNames(n.body as AnyNode, out);
      return;
    case 'TryStatement':
      varNames(n.block as AnyNode, out);
      varNames((n.handler as AnyNode | null)?.body as AnyNode | undefined, out);
      varNames(n.finalizer as AnyNode | null, out);
      return;
    case 'SwitchStatement':
      for (const c of n.cases as AnyNode[])
        for (const s of c.consequent as AnyNode[]) varNames(s, out);
      return;
    default:
      return;
  }
}

/** Names a function body or static block binds: its VarDeclaredNames and LexicallyDeclaredNames. */
function bodyNames(list: readonly AnyNode[]): string[] {
  const out = lexicalNames(list, []);
  for (const stmt of list) varNames(stmt, out);
  return out;
}

// --- edits ----------------------------------------------------------------------------------

function isForbidden(ctx: Ctx, start: number, end: number): boolean {
  for (const [s, e] of ctx.forbiddenSpans) {
    if (start >= s && end <= e) return true;
    if (end <= s) break;
  }
  return false;
}

/**
 * The one emitter of an opener/closer pair. Edits are emitted in output order at equal offsets
 * (the sort keeps emission order), so what `inside` emits, ending where the pair ends, closes first.
 */
function wrap(
  ctx: Ctx,
  span: { readonly start: number; readonly end: number },
  open: string,
  close: string,
  inside: () => void,
): void {
  emit(ctx, span.start, span.start, open);
  inside();
  emit(ctx, span.end, span.end, close);
}

function emit(ctx: Ctx, start: number, end: number, text: string): void {
  if (isForbidden(ctx, start, end)) return;
  // The first rewrite at a statement start that opens with `(` gets the `;` ASI would have put
  // before the original name.
  const asi = text.startsWith('(') && ctx.listStatementStarts.delete(start) ? ';' : '';
  ctx.edits.push({ start, end, text: asi + text });
}

/** Offset just past the operator `op` that follows `from` (whitespace, comments and `)` skipped). */
function operatorEnd(source: string, from: number, op: string): number {
  let i = from;
  for (;;) {
    if (source.startsWith('//', i)) i = source.slice(i).search(/[\n\r\u2028\u2029]/) + i;
    else if (source.startsWith('/*', i)) i = source.indexOf('*/', i + 2) + 2;
    else if (source[i] === ')' || /\s/.test(source[i] ?? '')) i++;
    else break;
  }
  if (!source.startsWith(op, i)) throw new Error(`internal: expected ${op} at ${i}`);
  return i + op.length;
}

const isNaming = (operator: string): boolean =>
  operator === '=' || operator === '&&=' || operator === '||=' || operator === '??=';

/** Reads the import once, as the operand of a compound, update or logical write. */
const importBox = (binding: ImportBinding): string => `({ v: ${renderImportBinding(binding)} }).v`;

/**
 * Compound `x op= e` and update `x++` / `--x` of an import: read, operate (ToNumeric/ToPrimitive
 * as the operator does), then assign the generated `const`, which throws.
 */
function rewriteReadWrite(
  ctx: Ctx,
  node: AnyNode,
  target: Identifier,
  binding: ImportBinding,
  value: AnyNode | null,
): void {
  wrap(ctx, node, `(${ctx.helpers.runtimeObject} = `, ')', () => {
    emit(ctx, target.start, target.end, importBox(binding));
    walk(value, ctx);
  });
}

/** Any other write to an import: `x = e`, a logical form, a destructuring or for-in/of target. */
function rewriteWrite(ctx: Ctx, node: AnyNode, target: Identifier, binding: ImportBinding): void {
  const constTarget = ctx.helpers.runtimeObject;
  const operator = node.type === 'AssignmentExpression' ? (node.operator as string) : '=';
  if (operator === '=') {
    emit(ctx, target.start, target.end, constTarget);
    return;
  }
  // Logical: reads the import; writes (and throws) only when the operator would assign.
  emit(ctx, target.start, target.end, importBox(binding));
  const at = operatorEnd(ctx.source, target.end, operator);
  emit(ctx, at, at, ` ${constTarget} =`);
}

/**
 * Walks `value`, written to the import `name` when a single-name target of `=`, a logical form
 * or a default (NamedEvaluation): an anonymous function or class is named `name` before the write
 * throws (a class's static code sees it), here by a literal key (a computed one overrides a
 * class's own static `name`; `__proto__` stays computed: `runtime-js/esm-import-proto-class-own-name`).
 */
function walkNamed(value: AnyNode, name: string | undefined, ctx: Ctx): void {
  const anonymous =
    value.type === 'ArrowFunctionExpression' ||
    ((value.type === 'FunctionExpression' || value.type === 'ClassExpression') && !value.id);
  if (name === undefined || !anonymous) {
    walk(value, ctx);
    return;
  }
  const key = name === '__proto__' ? '["__proto__"]' : JSON.stringify(name);
  wrap(ctx, value, `({ ${key}: `, ` })[${JSON.stringify(name)}]`, () => walk(value, ctx));
}

/** The import `target` names when it is an assignment's single-name target. */
function namedTarget(target: AnyNode, ctx: Ctx): string | undefined {
  if (target.type !== 'Identifier') return undefined;
  const name = target.name as string;
  return importAt(ctx, name) ? name : undefined;
}

// --- walk -----------------------------------------------------------------------------------

function walkStatements(list: readonly AnyNode[], ctx: Ctx): void {
  for (const child of list) {
    if (child.type === 'ExpressionStatement') ctx.listStatementStarts.add(child.start);
    walk(child, ctx);
  }
}

function walk(node: unknown, ctx: Ctx): void {
  if (!node || typeof node !== 'object') return;
  const n = node as AnyNode;
  if (typeof n.type !== 'string') return;

  switch (n.type) {
    case 'Program':
      walkStatements(n.body as AnyNode[], ctx);
      return;

    case 'BlockStatement': {
      const body = n.body as AnyNode[];
      const entered = enter(ctx, lexicalNames(body, []));
      walkStatements(body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'StaticBlock': {
      const body = n.body as AnyNode[];
      const entered = enter(ctx, bodyNames(body));
      walkStatements(body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'SwitchStatement': {
      const sw = n as unknown as SwitchStatement;
      walk(sw.discriminant, ctx);
      const cases = sw.cases as unknown as AnyNode[];
      const names: string[] = [];
      for (const c of cases) lexicalNames(c.consequent as AnyNode[], names);
      const entered = enter(ctx, names);
      for (const c of cases) {
        walk(c.test, ctx);
        walkStatements(c.consequent as AnyNode[], ctx);
      }
      leave(ctx, entered);
      return;
    }

    case 'ForStatement': {
      const fs = n as unknown as ForStatement;
      const init = fs.init as unknown as AnyNode | null;
      const entered = enter(ctx, lexicalNames(init ? [init] : [], []));
      walk(init, ctx);
      walk(fs.test, ctx);
      walk(fs.update, ctx);
      walk(fs.body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'ForInStatement':
    case 'ForOfStatement': {
      const fs = n as unknown as ForInStatement | ForOfStatement;
      const left = fs.left as unknown as AnyNode;
      const entered = enter(ctx, lexicalNames([left], []));
      walk(fs.right, ctx);
      if (left.type === 'VariableDeclaration') walk(left, ctx);
      else walkTarget(fs.left as Pattern, n, ctx);
      walk(fs.body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'CatchClause': {
      const cc = n as unknown as CatchClause;
      const names: string[] = [];
      if (cc.param) patternNames(cc.param, names);
      const entered = enter(ctx, names);
      if (cc.param) walkPatternExpressions(cc.param, ctx);
      walk(cc.body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      walkFunction(n as unknown as AcornFunction, ctx);
      return;

    case 'ClassDeclaration':
    case 'ClassExpression': {
      const c = n as unknown as ClassDeclaration | ClassExpression;
      const entered = enter(ctx, c.id ? [c.id.name] : []);
      walk(c.superClass, ctx);
      walk(c.body, ctx);
      leave(ctx, entered);
      return;
    }

    case 'VariableDeclaration':
      for (const d of (n as unknown as VariableDeclaration).declarations) {
        walkPatternExpressions(d.id, ctx);
        walk(d.init, ctx);
      }
      return;

    case 'AssignmentExpression': {
      const a = n as unknown as AssignmentExpression;
      const left = a.left as unknown as AnyNode;
      const name = namedTarget(left, ctx);
      const binding = name === undefined ? undefined : importAt(ctx, name);
      if (binding && !isNaming(a.operator)) {
        rewriteReadWrite(ctx, n, a.left as Identifier, binding, a.right as unknown as AnyNode);
        return;
      }
      walkTarget(a.left as Pattern, n, ctx);
      walkNamed(a.right as unknown as AnyNode, name, ctx);
      return;
    }

    case 'UpdateExpression': {
      const u = n as unknown as UpdateExpression;
      const arg = u.argument as unknown as AnyNode;
      const name = namedTarget(arg, ctx);
      const binding = name === undefined ? undefined : importAt(ctx, name);
      if (binding) rewriteReadWrite(ctx, n, u.argument as Identifier, binding, null);
      else walk(arg, ctx);
      return;
    }

    case 'Identifier': {
      const id = n as unknown as Identifier;
      const binding = importAt(ctx, id.name);
      if (binding) emit(ctx, id.start, id.end, renderImportBinding(binding));
      return;
    }

    case 'Property': {
      // Object literal (patterns go through `walkTarget`).
      const p = n as unknown as Property;
      if (p.computed) walk(p.key, ctx);
      if (p.shorthand && p.value.type === 'Identifier' && importAt(ctx, p.value.name)) {
        // `{ x }` → `{ x: <access> }`; `{ ["__proto__"]: … }`: an own property, not the prototype.
        const key = p.value.name === '__proto__' ? '["__proto__"]' : p.value.name;
        emit(ctx, p.value.start, p.value.start, `${key}: `);
      }
      walk(p.value, ctx);
      return;
    }

    case 'MemberExpression': {
      const me = n as unknown as MemberExpression;
      walk(me.object, ctx);
      if (me.computed) walk(me.property, ctx);
      return;
    }

    case 'MethodDefinition':
    case 'PropertyDefinition':
      if (n.computed === true) walk(n.key, ctx);
      walk(n.value, ctx);
      return;

    case 'LabeledStatement':
      walk(n.body, ctx);
      return;

    case 'MetaProperty': {
      const mp = n as unknown as MetaProperty;
      if (mp.meta.name === 'import' && mp.property.name === 'meta') {
        emit(ctx, mp.start, mp.end, ctx.helpers.importMeta);
      }
      return;
    }

    case 'ImportExpression': {
      const ie = n as unknown as ImportExpression;
      emit(ctx, ie.start, ie.start + 'import'.length, ctx.helpers.dynamicImport);
      walk(ie.source, ctx);
      walk(ie.options, ctx);
      return;
    }

    case 'CallExpression': {
      const call = n as unknown as { callee: AnyNode; arguments: AnyNode[]; optional?: boolean };
      // Module code is strict: `eval` cannot be bound, so a call of `eval` is a direct eval.
      const isDirectEval =
        call.optional !== true &&
        call.callee.type === 'Identifier' &&
        (call.callee as unknown as Identifier).name === 'eval';
      const replacement = isDirectEval
        ? rewriteDirectEvalImportArgument(call.arguments[0], ctx.helpers.dynamicImport)
        : null;
      walkCallee(call.callee, ctx);
      call.arguments.forEach((argument, index) => {
        if (index === 0 && replacement !== null)
          emit(ctx, argument.start, argument.end, replacement);
        else walk(argument, ctx);
      });
      return;
    }

    case 'TaggedTemplateExpression':
      walkCallee(n.tag as AnyNode, ctx);
      walk(n.quasi, ctx);
      return;

    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
      // Rewritten whole by the declaration plan.
      return;

    case 'ExportNamedDeclaration':
      // A re-export is rewritten whole; `export { a }` already has its getter edits.
      if (!n.source) walk(n.declaration, ctx);
      return;

    case 'ExportDefaultDeclaration':
      walk(n.declaration, ctx);
      return;

    case 'BreakStatement':
    case 'ContinueStatement':
    case 'PrivateIdentifier':
    case 'Literal':
    case 'TemplateElement':
    case 'ThisExpression':
    case 'Super':
    case 'DebuggerStatement':
    case 'EmptyStatement':
      return;

    default:
      for (const key of Object.keys(n)) {
        if (key === 'type' || key === 'start' || key === 'end') continue;
        const v = n[key];
        if (Array.isArray(v)) for (const item of v) walk(item, ctx);
        else walk(v, ctx);
      }
  }
}

/** A call's callee or a tag: an import there is called with no receiver. */
function walkCallee(callee: AnyNode, ctx: Ctx): void {
  const binding = callee.type === 'Identifier' ? importAt(ctx, callee.name as string) : undefined;
  if (binding) emit(ctx, callee.start, callee.end, renderImportBinding(binding, true));
  else walk(callee, ctx);
}

function walkFunction(fn: AcornFunction, ctx: Ctx): void {
  const ownName = fn.type === 'FunctionExpression' && fn.id ? enter(ctx, [fn.id.name]) : false;
  const paramNames: string[] = [];
  for (const p of fn.params) patternNames(p, paramNames);
  const params = enter(ctx, paramNames);
  for (const p of fn.params) walkPatternExpressions(p, ctx);
  if (fn.body.type === 'BlockStatement') {
    const body = fn.body.body as unknown as AnyNode[];
    const entered = enter(ctx, bodyNames(body));
    walkStatements(body, ctx);
    leave(ctx, entered);
  } else {
    walk(fn.body, ctx);
  }
  leave(ctx, params);
  leave(ctx, ownName);
}

/** Default values and computed keys of a binding pattern. */
function walkPatternExpressions(pat: Pattern, ctx: Ctx): void {
  switch (pat.type) {
    case 'ObjectPattern':
      for (const p of pat.properties) {
        if (p.type === 'RestElement') walkPatternExpressions(p.argument, ctx);
        else {
          if (p.computed) walk(p.key, ctx);
          walkPatternExpressions(p.value, ctx);
        }
      }
      return;
    case 'ArrayPattern':
      for (const el of pat.elements) if (el) walkPatternExpressions(el, ctx);
      return;
    case 'RestElement':
      walkPatternExpressions(pat.argument, ctx);
      return;
    case 'AssignmentPattern':
      walkPatternExpressions(pat.left, ctx);
      walk(pat.right, ctx);
      return;
    default:
      return;
  }
}

/** An assignment target: the left of `=`/`op=`, an update operand, a for-in/of head. */
function walkTarget(target: Pattern, write: AnyNode, ctx: Ctx): void {
  switch (target.type) {
    case 'Identifier': {
      const binding = importAt(ctx, target.name);
      if (binding) rewriteWrite(ctx, write, target, binding);
      return;
    }
    case 'ObjectPattern':
      for (const p of (target as ObjectPattern).properties) {
        if (p.type === 'RestElement') {
          walkTarget(p.argument, write, ctx);
          continue;
        }
        if (p.computed) walk(p.key, ctx);
        if (p.shorthand && p.key.type === 'Identifier' && importAt(ctx, p.key.name)) {
          // `{ x }` / `{ x = d }` → `{ x: <target> }` / `{ x: <target> = d }`.
          emit(ctx, p.key.start, p.key.start, `${p.key.name}: `);
        }
        walkTarget(p.value, write, ctx);
      }
      return;
    case 'ArrayPattern':
      for (const el of (target as ArrayPattern).elements) if (el) walkTarget(el, write, ctx);
      return;
    case 'RestElement':
      walkTarget(target.argument, write, ctx);
      return;
    case 'AssignmentPattern':
      walkTarget(target.left, write, ctx);
      walkNamed(
        target.right as unknown as AnyNode,
        namedTarget(target.left as unknown as AnyNode, ctx),
        ctx,
      );
      return;
    default:
      // MemberExpression.
      walk(target, ctx);
  }
}
