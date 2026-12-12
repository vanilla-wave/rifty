#!/usr/bin/env node
// Primordials-only check (ADR-0580; PR #482 review round 2, S2/S3): rifty's code on the paths
// Node's generated `events` reaches is written against the shared `primordials` object, so a guest
// replacing an intrinsic after start changes nothing there. Over exactly `FILES`, with the
// TypeScript checker, it refuses:
// - a read of a global builtin value (anything the default library declares: `Object`, `Map`,
//   `String`, `Reflect`, `console`, `queueMicrotask`, `globalThis`, …);
// - a call of a method the default library declares (`s.startsWith(…)`, `map.get(…)`,
//   `arr.slice(…)`): it is reached through the value's prototype;
// - a read of a prototype accessor (`size`, `description`, `byteLength`, …);
// - `instanceof` (reads `Symbol.hasInstance`); a spread, `for…of` or array destructuring (the live
//   array iterator); a template substitution or `+` operand that is not a primitive (coercion).
// Allowed: inside the top-level declarations a file lists in `CAPTURES` (its load-time captures),
// and type-only positions. `node tools/checks/primordials-only.mjs` exits 1 on a violation.
// Limits: a lint over these four files, no proof. Known bypasses (PR #482 review round 3, S2): a late
// destructuring (`const { slice } = s`), a computed member (`m['size']`), a method handed on
// (`R(s.slice, s)`), `any`-typed access (`(realm as any).Object.keys`), coercions by `+=`/`<`/`==`,
// `yield*`, and every file not listed (what the four call: `process.nextTick`/`emitWarning`,
// `AsyncResource`, rifty's `util.inspect` — declared, runtime-js/post-guest-paths-use-replaceable-intrinsics).
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The files on the paths Node's events reaches; per file, the top-level names that capture intrinsics. */
export const FILES = {
  'packages/io/src/events/bindings.ts': ['captureHost'],
  'packages/io/src/streams/node/bindings.ts': ['captureHost', 'sharedArrayBufferByteLength'],
  'packages/io/src/builtin-registry.ts': [],
  'packages/runtime-js/src/builtins/process-bootstrap-identity.ts': [],
  'packages/runtime-js/src/builtins/process-public.ts': ['realm'],
  // The isolate guest's stdout/stderr sink and what it imports (`primordials-only.test.ts` derives the set).
  'packages/isolate-guest/src/guest/stdio-streams.ts': ['PROCESS_FDS', 'LIFECYCLE'],
  'packages/isolate-guest/src/guest/text-codec.ts': [
    'Uint8ArrayPrimordial',
    'Uint16ArrayPrimordial',
    'TypeErrorPrimordial',
    'reflectApplyPrimordial',
    'fromCharCodePrimordial',
    'charCodeAtPrimordial',
    'objectAssignPrimordial',
    'TypedArrayPrototype',
    'typedArrayLengthPrimordial',
    'unitsBuffer',
  ],
  'packages/isolate-guest/src/guest/host-bridge.ts': [
    'rootGlobal',
    'snapshotMode',
    'notBound',
    'bridge',
    'bindHostBridge',
  ],
  // The isolate guest's URL engine from `new URL` to its instance, and zlib.wasm's bytes and module
  // it inflates with (ADR-0590; manager condition: nothing on that path is a guest's).
  'packages/isolate-guest/src/guest/node-url/ada.ts': [
    'apply',
    'InstanceCtor',
    'ModuleCtor',
    'instanceExports',
    'memoryBuffer',
    'TypedArrayPrototype',
    'typedArraySet',
    'typedArrayLength',
    'Uint8ArrayCtor',
    'Uint32ArrayCtor',
    'TypeErrorCtor',
    'RangeErrorCtor',
    'ErrorCtor',
    'defineProperty',
    'getPrototypeOf',
    'RangeErrorPrototype',
    'captureAdaWebAssembly',
  ],
  'packages/runtime-js/src/zlib-engine/wasm-bytes.ts': [
    'apply',
    'charCodeAt',
    'Uint8ArrayCtor',
    'ModuleCtor',
    'captureZlibWebAssembly',
  ],
};

const ACCESSORS = new Set([
  'size',
  'description',
  'byteLength',
  'byteOffset',
  'buffer',
  'exports',
  'flags',
  'source',
  '__proto__',
]);

const TYPED_ARRAY = /^(Big)?(Ui|I)nt(8|16|32|64)(Clamped)?Array$|^Float(16|32|64)Array$/;

const OPTIONS = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
};

/** Node's own primordials, captured when io evaluates: where an import walk stops. */
export const CAPTURE_ROOT = 'packages/io/src/primordials/node-primordials.ts';

/**
 * Every file `entry` reaches through value imports, by declaration (a barrel's re-export resolves to the file
 * that declares the binding), walking on through each; `stopAt` is not walked into. Type-only imports skipped.
 */
export function importClosure(entry, root = ROOT, stopAt = CAPTURE_ROOT) {
  const program = ts.createProgram([resolve(root, entry)], OPTIONS);
  const checker = program.getTypeChecker();
  const seen = new Set();
  const queue = [resolve(root, entry)];
  while (queue.length > 0) {
    const path = queue.pop();
    const rel = relative(root, path);
    if (seen.has(rel)) continue;
    seen.add(rel);
    if (rel === stopAt) continue;
    const sf = program.getSourceFile(path);
    if (sf === undefined) throw new Error(`importClosure: ${rel} not in the program`);
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || st.importClause?.isTypeOnly) continue;
      const clause = st.importClause;
      const names = [];
      if (clause?.name) names.push(clause.name);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name);
      if (bindings && ts.isNamedImports(bindings))
        for (const el of bindings.elements) if (!el.isTypeOnly) names.push(el.name);
      if (names.length === 0 || (bindings && ts.isNamespaceImport(bindings))) {
        // A side-effect or namespace import runs the whole module.
        const target = checker.getSymbolAtLocation(st.moduleSpecifier)?.valueDeclaration;
        if (target) queue.push(target.getSourceFile().fileName);
      }
      for (const name of names) {
        let sym = checker.getSymbolAtLocation(name);
        if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
        if (!sym || (sym.flags & ts.SymbolFlags.Value) === 0) continue;
        for (const decl of sym.declarations ?? []) queue.push(decl.getSourceFile().fileName);
      }
    }
  }
  return [...seen].sort();
}

/** Violations of `files` (path → captures), as `file:line:col message`. */
export function check(files = FILES, root = ROOT) {
  const paths = Object.keys(files).map((f) => resolve(root, f));
  const program = ts.createProgram(paths, OPTIONS);
  const checker = program.getTypeChecker();
  const isLib = (decl) => program.isSourceFileDefaultLibrary(decl.getSourceFile());
  const fromLib = (sym) => {
    const s = sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
    const decls = s?.declarations ?? [];
    // Any declaration in the default library: `@types/node` augments some (`interface Array` in its
    // `compatibility/indexable.d.ts`), and the value is still the builtin.
    return decls.some(isLib);
  };
  const primitive = (node) => {
    const t = checker.getTypeAtLocation(node);
    const flags =
      ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike |
      ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike |
      ts.TypeFlags.Null |
      ts.TypeFlags.Undefined |
      ts.TypeFlags.Never;
    const ok = (x) => (x.flags & flags) !== 0;
    return t.isUnion() ? t.types.every(ok) : ok(t);
  };
  const out = [];
  for (const path of paths) {
    const sf = program.getSourceFile(path);
    const rel = relative(root, path);
    const captures = new Set(files[rel] ?? []);
    const report = (node, message) => {
      const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      out.push(`${rel}:${line + 1}:${character + 1} ${message}`);
    };
    const visit = (node) => {
      // A load-time capture the file lists: its initializer may read intrinsics.
      if (
        (ts.isVariableStatement(node) || ts.isFunctionDeclaration(node)) &&
        node.parent === sf &&
        (ts.isFunctionDeclaration(node)
          ? captures.has(node.name?.text)
          : node.declarationList.declarations.every((d) => captures.has(d.name.getText(sf))))
      )
        return;
      if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        return;
      if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (
        ts.isIdentifier(node) &&
        isValueRead(node) &&
        (node.text === 'globalThis' || fromLib(checker.getSymbolAtLocation(node)))
      )
        report(node, `global builtin read: ${node.text}`);
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = node.expression;
        if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
          const sym = checker.getSymbolAtLocation(
            ts.isPropertyAccessExpression(callee) ? callee.name : callee.argumentExpression,
          );
          if (fromLib(sym)) report(callee, `method through a prototype: ${callee.getText(sf)}`);
        }
      }
      if (ts.isPropertyAccessExpression(node) && ACCESSORS.has(node.name.text)) {
        if (fromLib(checker.getSymbolAtLocation(node.name)))
          report(node, `prototype accessor read: ${node.getText(sf)}`);
      }
      // A typed array's `length` is `%TypedArray%.prototype`'s getter (an array's or a string's is own).
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'length' &&
        (checker.getSymbolAtLocation(node.name)?.declarations ?? []).some(
          (d) => isLib(d) && TYPED_ARRAY.test(d.parent?.name?.text ?? ''),
        )
      )
        report(node, `prototype accessor read: ${node.getText(sf)}`);
      if (ts.isBinaryExpression(node)) {
        if (node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword)
          report(node, 'instanceof reads Symbol.hasInstance');
        if (
          node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          !(primitive(node.left) && primitive(node.right))
        )
          report(node, `+ of a non-primitive: ${node.getText(sf).slice(0, 60)}`);
      }
      if (ts.isTemplateSpan(node) && !primitive(node.expression))
        report(
          node.expression,
          `template substitution of a non-primitive: ${node.expression.getText(sf)}`,
        );
      if (ts.isSpreadElement(node)) report(node, 'spread reads the live array iterator');
      if (ts.isForOfStatement(node)) report(node, 'for…of reads the live iterator');
      if (ts.isArrayBindingPattern(node))
        report(node, 'array destructuring reads the live iterator');
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

/** An identifier read as a value (not a declaration name, property name or type position). */
function isValueRead(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if (ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p))
    return p.name !== node;
  if (ts.isBindingElement(p) && p.propertyName === node) return false;
  if (
    (ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isClassDeclaration(p) ||
      ts.isBindingElement(p) ||
      ts.isFunctionExpression(p)) &&
    p.name === node
  )
    return false;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p)) return false;
  if (ts.isQualifiedName(p) || ts.isTypeReferenceNode(p) || ts.isExpressionWithTypeArguments(p))
    return false;
  if (ts.isTypeQueryNode(p)) return false;
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = check();
  for (const v of found) console.error(v);
  if (found.length > 0) {
    console.error(`primordials-only: ${found.length} violation(s)`);
    process.exit(1);
  }
  console.log(`primordials-only: ${Object.keys(FILES).length} files, no intrinsic read past load`);
}
