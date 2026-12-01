// A set of Node's builtin modules, unedited, behind Node's builtin loader (ADR-0575 §1 pipeline,
// first written for the stream core, PR #471; here shared). From the roots it takes:
// - whole modules: the file unedited, as the body of Node's builtin wrapper `function (exports,
//   require, module, process, internalBinding, primordials)`;
// - selected modules: the top-level statements the others read (closure by name; `E()`
//   registrations by error code), each unedited and in upstream order, under a narrowed
//   `const { … } = primordials;` header, the module's `prelude` (names read from a binding instead
//   of an upstream statement) and a `module.exports = { … }` of the names read;
// - every other id: `bind(id)`/`internalBinding(id)` at run time (the caller's bindings).
// Checked: sha256 per file (vendorReader); bound ids and members, internalBinding ids, host globals
// read against `expected` — a new upstream input is drift, not a silent gap.
import { createRequire } from 'node:module';

// acorn: runtime-js's own dependency, not a root one (a root `node_modules/acorn` changes the
// playground bundle's CJS interop, measured 2026-11-26). Pinned: its AST is the slicer's input.
export const acorn = createRequire(
  new URL('../../packages/runtime-js/package.json', import.meta.url),
)('acorn');
if (acorn.version !== '8.16.0')
  throw new Error(`acorn drift (${acorn.version}): re-probe ADR-0575`);

/** Every AST node under `node`: `cb(node, ancestors)`, ancestors ending in node. */
function visitAll(node, cb, ancestors = []) {
  if (node === null || typeof node !== 'object' || typeof node.type !== 'string') return;
  ancestors.push(node);
  cb(node, ancestors);
  for (const key of Object.keys(node)) {
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) visitAll(c, cb, ancestors);
    else if (v !== null && typeof v === 'object') visitAll(v, cb, ancestors);
  }
  ancestors.pop();
}
const walk = {
  full: (node, cb) => visitAll(node, (n) => cb(n)),
  fullAncestor: (node, cb) => visitAll(node, (n, anc) => cb(n, undefined, anc)),
};

const WRAPPER = new Set([
  'exports',
  'require',
  'module',
  'process',
  'internalBinding',
  'primordials',
]);

const parse = (text) =>
  acorn.parse(text, {
    ecmaVersion: 'latest',
    sourceType: 'script',
    allowReturnOutsideFunction: true,
  });

/** Identifiers a node reads that it does not declare itself (over-approximate on declarations). */
function freeNames(node) {
  const declared = new Set();
  const used = new Set();
  const addPattern = (p) => {
    if (!p) return;
    if (p.type === 'Identifier') declared.add(p.name);
    else if (p.type === 'ObjectPattern')
      for (const q of p.properties) addPattern(q.type === 'RestElement' ? q.argument : q.value);
    else if (p.type === 'ArrayPattern') for (const q of p.elements) addPattern(q);
    else if (p.type === 'RestElement') addPattern(p.argument);
    else if (p.type === 'AssignmentPattern') addPattern(p.left);
  };
  walk.fullAncestor(node, (n, _s, anc) => {
    const parent = anc[anc.length - 2];
    if (n.type === 'VariableDeclarator') addPattern(n.id);
    if (/Function/.test(n.type)) {
      if (n.id) declared.add(n.id.name);
      for (const p of n.params) addPattern(p);
    }
    if ((n.type === 'ClassDeclaration' || n.type === 'ClassExpression') && n.id)
      declared.add(n.id.name);
    if (n.type === 'CatchClause') addPattern(n.param);
    if (n.type !== 'Identifier' || !parent) return;
    if (parent.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
    if (
      (parent.type === 'Property' || /Method|PropertyDefinition/.test(parent.type)) &&
      parent.key === n &&
      !parent.computed &&
      !parent.shorthand
    )
      return;
    if (/Labeled|Break|Continue|MetaProperty/.test(parent.type)) return;
    used.add(n.name);
  });
  return [...used].filter((u) => !declared.has(u));
}

/** Top-level statements of a file by declared name; E('CODE', …) registrations by code. */
function index(text) {
  const byName = new Map();
  const errorDefs = new Map();
  const others = [];
  for (const st of parse(text).body) {
    const names = [];
    if (st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') names.push(st.id.name);
    if (st.type === 'VariableDeclaration')
      for (const d of st.declarations)
        walk.full(d.id, (n) => n.type === 'Identifier' && names.push(n.name));
    if (
      st.type === 'ExpressionStatement' &&
      st.expression.type === 'CallExpression' &&
      st.expression.callee.name === 'E'
    )
      errorDefs.set(st.expression.arguments[0].value, { st });
    else if (names.length) for (const n of names) byName.set(n, { st, names });
    else others.push({ st });
  }
  return { byName, errorDefs, others };
}

/**
 * Requires of a module text: id → member names read (destructured, `require(id).x`, or `x.y`
 * through the binding a `const x = require(id)` / `x ??= require(id)` declares).
 */
function requiresOf(text) {
  const out = new Map();
  const add = (id, n) => {
    if (!out.has(id)) out.set(id, new Set());
    if (n) out.get(id).add(n);
  };
  const names = (pat, id) => {
    if (pat.type === 'ObjectPattern')
      for (const p of pat.properties) add(id, p.key.name ?? p.key.value);
    else if (pat.type === 'Identifier')
      for (const m of text.matchAll(new RegExp(`(?<![\\w.$])${pat.name}\\.(\\w+)`, 'g')))
        add(id, m[1]);
  };
  walk.fullAncestor(parse(text), (n, _s, anc) => {
    if (n.type !== 'CallExpression' || n.callee.name !== 'require') return;
    const id = n.arguments[0].value;
    add(id);
    let parent = anc[anc.length - 2];
    if (parent.type === 'LogicalExpression' || parent.type === 'AssignmentExpression')
      parent = parent.type === 'AssignmentExpression' ? parent : anc[anc.length - 3];
    if (parent.type === 'MemberExpression' && parent.object === n) add(id, parent.property.name);
    else if (parent.type === 'VariableDeclarator') names(parent.id, id);
    else if (parent.type === 'AssignmentExpression') names(parent.left, id);
  });
  return out;
}
/** `codes: { ERR_X }` / `codes.ERR_X` reads of internal/errors. */
const codesOf = (text) => new Set(text.match(/\bERR_[A-Z0-9_]+\b/g) ?? []);
function declaredOf(text) {
  const s = new Set();
  for (const st of parse(text).body)
    for (const d of st.declarations ?? [])
      walk.full(d.id, (n) => n.type === 'Identifier' && s.add(n.name));
  return s;
}

/**
 * The module set from `roots`. `read(id)` returns a vendored, pinned text; `isWhole(id)` names the
 * whole modules; `prelude` maps each selected id to its prelude; `wants` seeds selected ids with
 * names read from outside the set (e.g. a binding re-exported to the host); `needCodes` seeds the
 * error codes; `expected` = { bindings, internalBindings, hostGlobals }.
 */
export async function buildModuleSet({
  label,
  roots,
  read,
  isWhole,
  prelude,
  wants: seed = {},
  needCodes: codes0 = [],
  expected,
}) {
  const whole = new Map();
  const wants = new Map(Object.entries(seed).map(([id, names]) => [id, new Set(names)]));
  const bindIds = new Map();
  const bindAdd = (id, members) => {
    if (!bindIds.has(id)) bindIds.set(id, new Set());
    for (const m of members) bindIds.get(id).add(m);
  };
  const needCodes = new Set(codes0);
  const visit = async (text) => {
    for (const c of codesOf(text)) needCodes.add(c);
    for (const [dep, members] of requiresOf(text)) {
      if (isWhole(dep)) {
        if (!whole.has(dep)) {
          const t = await read(dep);
          whole.set(dep, t);
          await visit(t);
        }
      } else if (dep in prelude) {
        if (!wants.has(dep)) wants.set(dep, new Set());
        for (const m of members) wants.get(dep).add(m);
      } else bindAdd(dep, members);
    }
  };
  for (const id of roots) {
    const t = await read(id);
    whole.set(id, t);
    await visit(t);
  }

  // Selected modules, to a fixpoint (a selection can read another selected module).
  const selected = new Map();
  const pendingWhole = new Set();
  const texts = new Map();
  for (const id of Object.keys(prelude)) texts.set(id, await read(id));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, pre] of Object.entries(prelude)) {
      const want = wants.get(id);
      if (!want) continue;
      const text = texts.get(id);
      const { byName, errorDefs, others } = index(text);
      const header = byName.get(
        [...byName.keys()].find(
          (k) => byName.get(k).st.declarations?.[0]?.init?.name === 'primordials',
        ),
      );
      const primNames = new Set(header ? header.names : []);
      const preludeNames = declaredOf(pre);
      const exportNames = [...want].map((n) => n.split('.')[0]);
      const take = new Set();
      const codes = new Set();
      const queue = [...exportNames];
      if (id === 'internal/errors') for (const c of needCodes) codes.add(c);
      const pull = (st) => {
        for (const f of freeNames(st)) queue.push(f);
        for (const c of codesOf(text.slice(st.start, st.end))) codes.add(c);
      };
      for (const c of codes) if (errorDefs.has(c)) pull(errorDefs.get(c).st);
      while (queue.length) {
        const n = queue.pop();
        if (take.has(n) || primNames.has(n) || preludeNames.has(n) || !byName.has(n)) continue;
        const entry = byName.get(n);
        if (entry === header) continue;
        for (const m of entry.names) take.add(m);
        pull(entry.st);
        // Statements that finish a taken binding: `x.y… = …` / ObjectDefineProperty(ies)(x, …).
        // Any other top-level call on it (`ObjectFreeze(x)`, `ObjectSetPrototypeOf(x, …)`) refuses:
        // dropped, the selection would differ from Node's module without a word.
        for (const o of others) {
          if (o.taken) continue;
          const e = o.st.expression;
          const assigned = e?.type === 'AssignmentExpression' ? rootName(e.left) : undefined;
          const called = e?.type === 'CallExpression' ? e.arguments[0]?.name : undefined;
          const target =
            assigned ?? (/^ObjectDefineProperties?$/.test(e?.callee?.name) ? called : undefined);
          if (target && entry.names.includes(target)) {
            o.taken = true;
            pull(o.st);
          } else if (called && entry.names.includes(called))
            throw new Error(
              `${label}: ${id} completes ${called} by an unrecognised statement: ${text.slice(o.st.start, o.st.end).slice(0, 80)}`,
            );
        }
        if (id === 'internal/errors')
          for (const c of codes)
            if (errorDefs.has(c) && !errorDefs.get(c).taken) {
              errorDefs.get(c).taken = true;
              pull(errorDefs.get(c).st);
            }
      }
      // Upstream order: each kept statement unedited, where it stands.
      const parts = [];
      const usedPrims = new Set();
      for (const st of parse(text).body) {
        const isE = st.type === 'ExpressionStatement' && st.expression.callee?.name === 'E';
        const keep = isE
          ? codes.has(st.expression.arguments[0].value)
          : others.some((o) => o.taken && o.st.start === st.start) ||
            [...take].some((n) => byName.get(n).st.start === st.start);
        if (!keep || (header && st.start === header.st.start)) continue;
        parts.push(text.slice(st.start, st.end));
        for (const f of freeNames(st)) if (primNames.has(f)) usedPrims.add(f);
      }
      const missing = exportNames.filter((n) => !take.has(n) && !preludeNames.has(n));
      if (missing.length) throw new Error(`${label}: ${id} has no top-level ${missing.join(', ')}`);
      const prims = [...usedPrims].sort();
      const head = prims.length ? `const {\n  ${prims.join(',\n  ')},\n} = primordials;\n` : '';
      const body = `'use strict';\n${head}${pre}${parts.join('\n')}\nmodule.exports = { ${[...new Set(exportNames)].sort().join(', ')} };\n`;
      if (selected.get(id) !== body) {
        selected.set(id, body);
        changed = true;
        for (const [dep, members] of requiresOf(body)) {
          if (dep in prelude) {
            if (!wants.has(dep)) wants.set(dep, new Set());
            for (const m of members) wants.get(dep).add(m);
          } else if (isWhole(dep)) {
            if (!whole.has(dep)) pendingWhole.add(dep);
          } else bindAdd(dep, members);
        }
        for (const c of codesOf(body)) needCodes.add(c);
      }
    }
    // A whole module a selection requires (`internal/errors` → `internal/assert`).
    for (const dep of pendingWhole) {
      if (whole.has(dep)) continue;
      const t = await read(dep);
      whole.set(dep, t);
      await visit(t);
      changed = true;
    }
    pendingWhole.clear();
  }

  // Every name a module reads: declared in it, a primordial, a wrapper parameter or a host global.
  const primordialNames = new Set();
  const hostGlobals = new Set();
  const internalBindings = new Set();
  for (const [, text] of [...whole, ...selected]) {
    const ast = parse(text);
    const top = new Set();
    for (const st of ast.body) {
      if (st.id) top.add(st.id.name);
      for (const d of st.declarations ?? []) {
        walk.full(d.id, (n) => n.type === 'Identifier' && top.add(n.name));
        if (d.init?.name === 'primordials')
          for (const p of d.id.properties) primordialNames.add(p.key.name);
      }
    }
    for (const m of text.matchAll(/internalBinding\('([^']+)'\)/g)) internalBindings.add(m[1]);
    for (const f of freeNames(ast)) if (!top.has(f) && !WRAPPER.has(f)) hostGlobals.add(f);
  }
  const found = {
    bindings: Object.fromEntries([...bindIds].sort().map(([k, v]) => [k, [...v].sort()])),
    internalBindings: [...internalBindings].sort(),
    hostGlobals: [...hostGlobals].sort(),
  };
  for (const key of Object.keys(expected))
    if (JSON.stringify(found[key]) !== JSON.stringify(expected[key]))
      throw new Error(`${label} anchor drift: ${key} ${JSON.stringify(found[key])}`);
  const modules = [
    ...[...whole].map(([id, text]) => ({ id, kind: 'whole', text })),
    ...[...selected].map(([id, text]) => ({ id, kind: 'selected', text })),
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { modules, found, primordials: [...primordialNames].sort() };
}

/** The identifier a member chain starts at (`a.b.c` → `a`). */
function rootName(node) {
  let n = node;
  while (n?.type === 'MemberExpression') n = n.object;
  return n?.type === 'Identifier' && n !== node ? n.name : undefined;
}

/**
 * Node's builtin loader over `modules`, as `BuiltinModule.compileForInternalLoader` (v24.16.0
 * `internal/bootstrap/realm`): a module `loading` or `loaded` returns its exports (a cycle sees
 * partial exports); an evaluation that throws leaves it neither, so the next `require` evaluates it
 * again into the same `exports`; plain call (`this` undefined); no intrinsic read at call time.
 * Declarations only, so a bundle that never calls the factory drops it. An `epilogues[id]` line runs
 * after a module's own text, in its scope (a module-local value onto its \`module\` record, never
 * onto its exports: \`require(id)\` keeps Node's shape). The factory's own parameters
 * are named apart from the wrapper's, so a bundler never renames an identifier in Node's text.
 * `primordialsFrom`: the module that exports `primordials`, imported by the output itself — a factory
 * without it takes them as its first parameter. `head`: more lines before the factory;
 * `guard`: lines it starts with.
 */
export function loaderSource(
  label,
  factory,
  { modules, found, primordials },
  epilogues = {},
  { primordialsFrom, head = '', guard = '' } = {},
) {
  const own = primordialsFrom !== undefined;
  return `${own ? `import { primordials as setPrimordials } from '${primordialsFrom}';\n` : ''}export const PRIMORDIALS = ${JSON.stringify(primordials)};
export const BINDINGS = ${JSON.stringify(Object.keys(found.bindings))};
export const INTERNAL_BINDINGS = ${JSON.stringify(found.internalBindings)};
${head}export default function ${factory}(${own ? '' : 'setPrimordials, '}setInternalBinding, bind, setProcess) {
  for (let i = 0; i < PRIMORDIALS.length; i++)
    if (setPrimordials[PRIMORDIALS[i]] === undefined) throw new TypeError('${label}: no primordial ' + PRIMORDIALS[i]);
${guard}  const defs = {
    __proto__: null,
${modules.map(({ id, text }) => `${JSON.stringify(id)}: function (exports, require, module, process, internalBinding, primordials) {\n${text}${epilogues[id] === undefined ? '' : `\n${epilogues[id]}`}\n}`).join(',\n')}
  };
  const cache = { __proto__: null };
  function load(id) {
    const def = defs[id];
    if (def === undefined) return bind(id);
    const module = (cache[id] ??= { exports: {}, loaded: false, loading: false });
    if (module.loaded || module.loading) return module.exports;
    module.loading = true;
    try {
      def(module.exports, load, module, setProcess, setInternalBinding, setPrimordials);
      module.loaded = true;
    } finally {
      module.loading = false;
    }
    return module.exports;
  }
  /** A loaded module's record (\`module\`): where a declared epilogue leaves a module-local value. */
  load.moduleOf = function moduleOf(id) {
    load(id);
    return cache[id];
  };
  return load;
}
`;
}
