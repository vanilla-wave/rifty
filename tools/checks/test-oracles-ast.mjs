/**
 * AST core of `check:test-oracles`: one TypeScript program over the scanned files (no type check,
 * no lib), identifiers resolved to their declarations through relative imports, constants folded.
 */
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';

const RESOLVE_EXTS = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '.js',
  '/index.ts',
  '/index.mjs',
  '/index.js',
];
const CODE_RE = /\.[cm]?[jt]sx?$/;

/** Relative import → repo path, or null: package specifiers are not followed. */
export function resolveImport(from, spec, exists) {
  if (!spec.startsWith('.')) return null;
  const base = normalize(join(dirname(from), spec)).replaceAll('\\', '/');
  const candidates = [...RESOLVE_EXTS.map((e) => base + e), base.replace(/\.[cm]?js$/, '.ts')];
  return candidates.find((p) => CODE_RE.test(p) && exists(p)) ?? null;
}

/** Module specifiers a file imports or re-exports. */
export function importsOf(sf) {
  const out = [];
  for (const st of sf.statements)
    if (
      (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) &&
      st.moduleSpecifier &&
      ts.isStringLiteral(st.moduleSpecifier)
    )
      out.push(st.moduleSpecifier.text);
  return out;
}

/** Calls that open a test or suite: their callbacks are test bodies. */
export const TEST_FN = new Set(['it', 'test', 'describe', 'suite', 'bench']);
/** Calls that only read what they are handed. */
const READERS =
  /^(expect(\.\w+)?|JSON\.stringify|Object\.(freeze|keys|values|entries|isFrozen|getOwnPropertyNames)|structuredClone|String|Number|Boolean|Array\.isArray|console\.\w+)$/;
/** Methods that change their receiver: a write to it. */
const MUTATORS = new Set([
  'push',
  'unshift',
  'splice',
  'pop',
  'shift',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
  'set',
  'add',
  'delete',
  'clear',
]);

/** `a.b(` → `b`, `f(` → `f`, else ''. */
export const calleeOf = (call) => {
  const c = strip(call.expression);
  return ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : '';
};

export const PAGE_FNS =
  /^(evaluate|evaluateHandle|evaluateAll|\$eval|\$\$eval|waitForFunction|addInitScript)$/;
/** `node` is in a callback a Playwright page runs in the browser: another realm, another clock. */
export function inPage(node) {
  for (let p = node.parent; p; p = p.parent)
    if (isFn(p) && ts.isCallExpression(p.parent) && p.parent.arguments.includes(p))
      if (PAGE_FNS.test(calleeOf(p.parent))) return true;
  return false;
}

export const parse = (fileName, text) =>
  ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, true);

export const isFn = (n) =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n) ||
  ts.isGetAccessorDeclaration(n);

export const isLoop = (n) =>
  ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForStatement(n) || ts.isForOfStatement(n);

export const isAssignment = (n) =>
  ts.isBinaryExpression(n) &&
  n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

/** Visit `node`'s subtree without entering nested functions; `visit` returning false prunes. */
export function walkBody(node, visit) {
  const go = (n) => {
    if (visit(n) === false || isFn(n)) return;
    ts.forEachChild(n, go);
  };
  ts.forEachChild(node, go);
}

/**
 * The field of its root a write changes: `r.ms = …`, `r.ms.push(…)` → `ms`; `*` when it replaces
 * or mutates the root whole (`r = …`, `r.push(…)`) or the field is computed.
 */
export function fieldOfWrite(w) {
  let x = strip(
    isAssignment(w) ? w.left : ts.isCallExpression(w) ? w.expression.expression : w.operand,
  );
  let name = '*';
  while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
    name = ts.isPropertyAccessExpression(x)
      ? x.name.text
      : ts.isStringLiteralLike(x.argumentExpression)
        ? x.argumentExpression.text
        : '*';
    x = strip(x.expression);
  }
  return name;
}

export function enclosingFn(node) {
  for (let p = node.parent; p; p = p.parent) if (isFn(p)) return p;
  return null;
}

export function strip(e) {
  let x = e;
  while (
    x &&
    (ts.isParenthesizedExpression(x) ||
      ts.isAsExpression(x) ||
      ts.isNonNullExpression(x) ||
      ts.isSatisfiesExpression(x) ||
      ts.isTypeAssertionExpression(x))
  )
    x = x.expression;
  return x;
}

/** `a.b.c(` → `c`, `f(` → `f`. */
export function calleeName(call) {
  const c = strip(call.expression);
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return null;
}

/** Root identifier of a callee chain: `test.describe.configure(` → `test`, `it.each(t)(` → `it`. */
export function chainRoot(e) {
  return chainRootNode(e)?.text ?? null;
}

/** The identifier a call chain starts from (`it` of `it.each(…)(…)`), or null. */
function chainRootNode(e) {
  for (let x = strip(e); x; ) {
    if (ts.isIdentifier(x)) return x;
    if (ts.isPropertyAccessExpression(x) || ts.isCallExpression(x)) x = strip(x.expression);
    else if (ts.isTaggedTemplateExpression(x)) x = strip(x.tag);
    else return null;
  }
  return null;
}

const printer = ts.createPrinter({ removeComments: true });
const squash = (t) =>
  t
    .replace(/\s+/g, ' ')
    .replace(/,\s*(?=[)\]}])/g, '')
    .replace(/([([]) /g, '$1')
    .replace(/ (?=[)\]])/g, '');
const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
]);
/** A literal as written, one line: CRLF is LF (as a template reads it), `%` and LF escaped. */
const literal = (t) => t.replace(/\r\n?/g, '\n').replace(/%/g, '%25').replace(/\n/g, '%0A');
/**
 * Canonical one-line text of a node: formatting, comments and trailing commas do not count; a
 * literal's contents do (`'p  cut off'` is another outcome). Literals are found in the node's own
 * tree, in order, and kept verbatim in the printed text.
 */
export const norm = (node) => {
  const text = printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
  const lits = [];
  const sf = node.getSourceFile();
  const walk = (n) => {
    if (LITERALS.has(n.kind)) lits.push(n.getText(sf));
    else ts.forEachChild(n, walk);
  };
  if (LITERALS.has(node.kind)) lits.push(node.getText(sf));
  else ts.forEachChild(node, walk);
  let out = '';
  let at = 0;
  for (const lit of lits) {
    const k = text.indexOf(lit, at);
    if (k < 0) continue;
    out += squash(text.slice(at, k)) + literal(lit);
    at = k + lit.length;
  }
  return (out + squash(text.slice(at))).replace(/;$/, '').trim();
};

/**
 * @param {{ root: string, files: string[], readFile: (rel: string) => string | undefined,
 *   parsed?: Map<string, ts.SourceFile> }} opts
 */
export function createCore({ root, files, readFile, parsed = new Map() }) {
  const abs = (rel) => join(root, rel);
  const relOf = (name) => (name.startsWith(`${root}/`) ? name.slice(root.length + 1) : name);
  const exists = (rel) => parsed.has(rel) || readFile(rel) !== undefined;
  const program = ts.createProgram({
    rootNames: files.map(abs),
    options: {
      noResolve: true,
      noLib: true,
      allowJs: true,
      types: [],
      noEmit: true,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
    },
    host: {
      ...ts.createCompilerHost({}),
      getSourceFile: (name) => {
        const rel = relOf(name);
        if (!parsed.has(rel)) {
          const text = readFile(rel);
          if (text === undefined) return undefined;
          parsed.set(rel, parse(name, text));
        }
        return parsed.get(rel);
      },
      fileExists: (name) => exists(relOf(name)),
      readFile: (name) => readFile(relOf(name)),
    },
  });
  const checker = program.getTypeChecker();
  const sfOf = (rel) => program.getSourceFile(abs(rel));
  const fileOf = (node) => relOf(node.getSourceFile().fileName);

  /** The declaration `id` names in its own file (imports not followed). */
  function localDecl(id) {
    const sym = ts.isShorthandPropertyAssignment(id.parent)
      ? checker.getShorthandAssignmentValueSymbol(id.parent)
      : checker.getSymbolAtLocation(id);
    return pick(sym?.declarations);
  }

  /** A symbol's declaration; of an overloaded function, the implementation, not a signature. */
  const pick = (ds = []) => ds.find((d) => isFn(d) && d.body) ?? ds[0] ?? null;

  const declMemo = new Map();
  /** The declaration `id` refers to, through imports and re-exports of scanned files. */
  function declOf(id) {
    if (!declMemo.has(id)) declMemo.set(id, follow(localDecl(id), 0));
    return declMemo.get(id);
  }

  /** Module an import/re-export names, as `{ from, name }`, or null. */
  function importOf(d) {
    if (ts.isImportSpecifier(d))
      return { decl: d.parent.parent.parent, name: (d.propertyName ?? d.name).text };
    if (ts.isImportClause(d)) return { decl: d.parent, name: 'default' };
    if (ts.isExportSpecifier(d) && d.parent.parent.moduleSpecifier)
      return { decl: d.parent.parent, name: (d.propertyName ?? d.name).text };
    return null;
  }

  /** Specifier text of the import that declares `d`, or null. */
  function importSource(d) {
    const decl = ts.isNamespaceImport(d) ? d.parent.parent : (importOf(d)?.decl ?? null);
    return decl && ts.isStringLiteral(decl.moduleSpecifier) ? decl.moduleSpecifier.text : null;
  }

  function follow(d, depth) {
    if (!d || depth > 8) return d ?? null;
    const imp = importOf(d);
    if (!imp) {
      if (ts.isExportSpecifier(d))
        return follow(
          pick(checker.getExportSpecifierLocalTargetSymbol(d)?.declarations),
          depth + 1,
        );
      return d;
    }
    const spec = imp.decl.moduleSpecifier;
    const target = ts.isStringLiteral(spec) ? resolveImport(fileOf(d), spec.text, exists) : null;
    const sf = target && sfOf(target);
    const mod = sf && checker.getSymbolAtLocation(sf);
    if (!mod) return d;
    const exp = checker.getExportsOfModule(mod).find((s) => s.escapedName === imp.name);
    return exp ? follow(pick(exp.declarations), depth + 1) : d;
  }

  /**
   * The function a callee names, if we can read its body: `f(`, or `o.f(` where `o` is a namespace
   * import or a const object literal. Other receivers would need type inference: not followed.
   */
  function fnOf(expr, depth = 0) {
    const e = strip(expr);
    if (depth > 8) return null;
    let d = null;
    if (ts.isIdentifier(e)) d = declOf(e);
    else if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(strip(e.expression)))
      d = memberOf(strip(e.expression), e.name.text);
    if (!d) return null;
    if (isFn(d)) return d.body ? d : null;
    const init = (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) && d.initializer;
    if (!init) return null;
    const x = strip(init);
    // `const pause = sleep`, `const pause = helpers.sleep`
    return isFn(x) ? x : fnOf(x, depth + 1);
  }

  const scopeMemo = new Map();
  /** Per declaration in `scope`: its own writes, and the calls it is handed to (`f(d)`). */
  function scopeOf(d) {
    const scope = enclosingFn(d) ?? d.getSourceFile();
    if (!scopeMemo.has(scope)) {
      const writes = new Map();
      const handed = new Map();
      const add = (map, at, v) => map.set(at, (map.get(at) ?? []).concat(v));
      const note = (target, n) => {
        let x = strip(target);
        while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x))
          x = strip(x.expression);
        const at = ts.isIdentifier(x) && declOf(x);
        if (at) add(writes, at, n);
      };
      const go = (n) => {
        if (isAssignment(n)) note(n.left, n);
        if (
          (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
          (n.operator === ts.SyntaxKind.PlusPlusToken ||
            n.operator === ts.SyntaxKind.MinusMinusToken)
        )
          note(n.operand, n);
        if (ts.isCallExpression(n)) {
          if (ts.isPropertyAccessExpression(n.expression) && MUTATORS.has(n.expression.name.text))
            note(n.expression.expression, n);
          n.arguments.forEach((a, i) => {
            const at = ts.isIdentifier(strip(a)) && declOf(strip(a));
            const reads =
              READERS.test(n.expression.getText()) || chainRoot(n.expression) === 'expect';
            if (at && !reads) add(handed, at, { call: n, i });
          });
        }
        ts.forEachChild(n, go);
      };
      go(scope);
      scopeMemo.set(scope, { writes, handed });
    }
    const { writes, handed } = scopeMemo.get(scope);
    return { writes: writes.get(d) ?? [], handed: handed.get(d) ?? [] };
  }

  const writesMemo = new Map();
  /**
   * Writes to what `d` declares after its initializer: assignments of any operator, `++`/`--` and
   * mutating calls (`times.push(…)`), to it or a property path rooted at it (`x = …`,
   * `o.ms /= 1000`), as whole expressions — also those a helper it is handed to makes on that
   * parameter, transitively (rebinding the parameter itself, `o = { ...o }`, is not one). Maps each
   * write to every chain of calls that hands `d` down to where it is made (`[[]]` for its own).
   */
  function writesVia(d) {
    if (writesMemo.has(d)) return writesMemo.get(d);
    const { writes, handed } = scopeOf(d);
    const out = new Map(writes.map((w) => [w, [[]]]));
    writesMemo.set(d, out); // a cycle reads what is found so far
    for (const { call, i } of handed) {
      const p = fnOf(call.expression)?.parameters[i];
      if (!p) continue;
      for (const [w, vias] of writesVia(p)) {
        if (isAssignment(w) && ts.isIdentifier(strip(w.left))) continue;
        const mine = out.get(w) ?? [];
        out.set(w, [...mine, ...vias.slice(0, 8).map((via) => [call, ...via])].slice(0, 16));
      }
    }
    return out;
  }
  const writesOf = (d) => writesVia(d).keys();

  const propsMemo = new Map();
  /**
   * Fields of the object `d` declares that may change: written (here or by a helper it is handed
   * to), or `*` when it is replaced, mutated whole, or handed to a function out of sight that is not
   * a known reader (`JSON.stringify`, `Object.freeze` …).
   */
  function writtenProps(d) {
    if (propsMemo.has(d)) return propsMemo.get(d);
    const out = new Set();
    propsMemo.set(d, out);
    for (const w of writesOf(d)) {
      // A parameter rebound (`o = { ...o }`) leaves the caller's object as it was.
      if (ts.isParameter(d) && isAssignment(w) && ts.isIdentifier(strip(w.left))) continue;
      out.add(fieldOfWrite(w));
    }
    for (const { call, i } of scopeOf(d).handed) {
      const fn = fnOf(call.expression);
      if (!fn) out.add('*');
      // What may change it through the parameter it is handed as (an opaque write there too).
      else if (fn.parameters[i]) for (const x of writtenProps(fn.parameters[i])) out.add(x);
    }
    return out;
  }

  function memberOf(objId, name) {
    const local = localDecl(objId);
    if (local && ts.isNamespaceImport(local)) {
      const spec = local.parent.parent.moduleSpecifier;
      const target = ts.isStringLiteral(spec)
        ? resolveImport(fileOf(local), spec.text, exists)
        : null;
      const sf = target && sfOf(target);
      const mod = sf && checker.getSymbolAtLocation(sf);
      const exp = mod && checker.getExportsOfModule(mod).find((s) => s.escapedName === name);
      return exp ? follow(pick(exp.declarations), 0) : null;
    }
    const d = declOf(objId);
    const init =
      d &&
      ts.isVariableDeclaration(d) &&
      ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const &&
      d.initializer &&
      strip(d.initializer);
    if (!init || !ts.isObjectLiteralExpression(init)) return null;
    const written = writtenProps(d);
    if (written.has(name) || written.has('*')) return null;
    return (
      init.properties.find(
        (p) =>
          (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name.getText() === name,
      ) ?? null
    );
  }

  /** Numeric value of `e`; `params` binds parameter declarations to call-site values. */
  function num(e, params, depth = 0) {
    const x = strip(e);
    if (!x || depth > 8) return undefined;
    if (ts.isNumericLiteral(x)) return Number(x.text.replaceAll('_', ''));
    if (ts.isBigIntLiteral(x)) return Number(x.text.replaceAll('_', '').slice(0, -1));
    if (ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.MinusToken) {
      const v = num(x.operand, params, depth + 1);
      return v === undefined ? undefined : -v;
    }
    if (ts.isBinaryExpression(x)) {
      const a = num(x.left, params, depth + 1);
      const b = num(x.right, params, depth + 1);
      if (a === undefined || b === undefined) return undefined;
      switch (x.operatorToken.kind) {
        case ts.SyntaxKind.PlusToken:
          return a + b;
        case ts.SyntaxKind.MinusToken:
          return a - b;
        case ts.SyntaxKind.AsteriskToken:
          return a * b;
        case ts.SyntaxKind.SlashToken:
          return a / b;
        case ts.SyntaxKind.LessThanLessThanToken:
          return a * 2 ** b;
        default:
          return undefined;
      }
    }
    // `CFG.wait`: a property of a `const` object literal, or a namespace import's `const`.
    if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression)) {
      const m = memberOf(x.expression, x.name.text);
      const held =
        m && ts.isPropertyAssignment(m)
          ? m.initializer
          : m && ts.isVariableDeclaration(m) && ts.getCombinedNodeFlags(m) & ts.NodeFlags.Const
            ? m.initializer
            : null;
      return held ? num(held, undefined, depth + 1) : undefined;
    }
    if (ts.isIdentifier(x)) {
      const d = declOf(x);
      if (!d) return undefined;
      if (params?.has(d)) return params.get(d);
      if (
        ts.isVariableDeclaration(d) &&
        d.initializer &&
        ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const
      )
        return num(d.initializer, params, depth + 1);
    }
    return undefined;
  }

  /** `e`, or what the `const` it names holds (through `const` chains). */
  function resolveConst(e, depth = 0) {
    const x = strip(e);
    if (!x || depth > 8 || !ts.isIdentifier(x)) return x;
    const d = declOf(x);
    return d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const
      ? resolveConst(d.initializer, depth + 1)
      : x;
  }

  /** A call of a test function (`it`, `describe.each(…)`), also through a `const` alias (`carrier`). */
  function isTestCall(call) {
    let root = chainRootNode(call.expression);
    for (let i = 0; root && i < 8; i++) {
      if (TEST_FN.has(root.text)) return true;
      // `import { test as base }`, `const test = base.extend(…)`.
      const local = localDecl(root);
      if (
        local &&
        ts.isImportSpecifier(local) &&
        TEST_FN.has((local.propertyName ?? local.name).text)
      )
        return true;
      const r = resolveConst(root);
      if (r === root) return false;
      root = chainRootNode(r);
    }
    return false;
  }

  return {
    program,
    sfOf,
    isTestCall,
    writesOf,
    writesVia,
    fileOf,
    exists,
    localDecl,
    declOf,
    importSource,
    fnOf,
    memberOf,
    num,
    resolveConst,
  };
}
