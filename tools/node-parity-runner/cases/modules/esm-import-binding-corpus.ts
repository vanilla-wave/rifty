/**
 * Generated corpus: what an imported name means in an ES module (scope, writes, ASI; ADR-0009
 * Correction 2026-12-09). No expectation is written
 * here: every carrier runs the same files in live Node and in rifty and compares the lines.
 *
 * Families (each a full product of its axes; combinations JavaScript rejects are not generated):
 * - `scope`: binding form of a local `x` × nesting construct holding it × enclosing var scope ×
 *   reference position × access (read / write forms).
 * - `param`: function kind × parameter form × reference position × access.
 * - `write`: access (every write form) × enclosing var scope × nesting construct, no local `x`.
 * - `asi`: token ending the previous line × statement list × imported name's statement form.
 * - `write-value`: write form × the value written (NamedEvaluation, nested rewrites in it).
 * - `receiver`: imported function's kind × call form (`this` of a call through an import).
 * Every case runs under each import kind (`named`, `default`, `namespace`, `aliased` string name),
 * and the files run as a `.mjs` entry, as modules it imports, and by `require(esm)` from a `.cjs`.
 */

export const IMPORT_KINDS = ['named', 'default', 'namespace', 'aliased'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface CorpusCase {
  readonly family:
    | 'scope'
    | 'param'
    | 'write'
    | 'write-value'
    | 'context'
    | 'tdz'
    | 'asi'
    | 'receiver'
    | 'seed';
  /** Axis name → value; `label` joins them. */
  readonly axes: Readonly<Record<string, string>>;
  /** Statements placed in a `try` block of the chunk module; `ID` is replaced by the row id. */
  readonly code: string;
  /** Code that must sit directly in the module's statement list (no `try`): reads only. */
  readonly topLevel?: true;
  /** Runs while the imported module is still evaluating (its bindings in TDZ): `corpusFiles`. */
  readonly tdz?: true;
  /** One more import, in the import kind of its chunk: local name and module. */
  readonly extraImport?: { readonly local: string; readonly from: string };
}

// Access forms at a reference site: the expression whose value (or throw) is recorded.
const ACCESS: Readonly<Record<string, string>> = {
  read: `rec('ID', x);`,
  'shorthand-read': `rec('ID', ({ x }).x);`,
  assign: `rec('ID', (x = 'W', x));`,
  compound: `rec('ID', (x += '+', x));`,
  'update-postfix': `rec('ID', (x++, x));`,
  'update-prefix': `rec('ID', (--x, x));`,
  'logical-and': `rec('ID', (x &&= 'W', x));`,
  'logical-or': `rec('ID', (x ||= 'W', x));`,
  'logical-nullish': `rec('ID', (x ??= 'W', x));`,
  'array-target': `rec('ID', ([x] = ['W'], x));`,
  'object-target': `rec('ID', ({ k: x } = { k: 'W' }, x));`,
  'shorthand-target': `rec('ID', ({ x } = { x: 'W' }, x));`,
  'shorthand-default-target': `rec('ID', ({ x = 'W' } = {}, x));`,
  'rest-target': `rec('ID', ([...x] = ['W'], x));`,
  'nested-target': `rec('ID', ([{ k: [x] }] = [{ k: ['W'] }], x));`,
  'for-of-target': `rec('ID', (() => { for (x of ['W']); return x; })());`,
  'for-in-target': `rec('ID', (() => { for (x in { W: 1 }); return x; })());`,
  'rhs-order': `rec('ID', (x = (rec('ID.rhs', 'ran'), 'W'), x));`,
  // Destructuring stops at the first import target: no later target or value is evaluated.
  'array-target-stops': `rec('ID', ([({}).a, x, (rec('ID.after', 'ran'), {}).b] = ['W', 'W', 'W'], x));`,
  // An anonymous class written to `x` is named `x` (NamedEvaluation) before the write throws.
  'assign-class': `rec('ID', (x = class { static { rec('ID.name', this.name); } }, x));`,
  'logical-and-class': `rec('ID', (x &&= class { static { rec('ID.name', this.name); } }, x));`,
  'array-default-class': `rec('ID', ([x = class { static { rec('ID.name', this.name); } }] = [], x));`,
  'shorthand-default-class': `rec('ID', ({ x = class { static { rec('ID.name', this.name); } } } = {}, x));`,
};
const SCOPE_ACCESS = ['read', 'assign', 'shorthand-target', 'update-postfix'] as const;

// Statement declarations of a local `x`. `OWN` marks a body of the declaration itself (a
// reference there sees what the declaration binds for its own body).
interface Decl {
  readonly text: string;
  readonly own?: true;
  /** Function-scoped (`var`): at module level it would redeclare the import (SyntaxError). */
  readonly varScoped?: true;
  /** A Statement (allowed as a lone `if` body); declarations are not. */
  readonly statement?: true;
}
const DECLS: Readonly<Record<string, Decl>> = {
  none: { text: '', statement: true },
  var: { text: `var x = 'L';`, varScoped: true, statement: true },
  let: { text: `let x = 'L';` },
  const: { text: `const x = 'L';` },
  function: { text: 'function x() { OWN } x();', own: true },
  'async-function': { text: 'async function x() {}' },
  class: { text: 'class x { static { OWN } }', own: true },
  'var-array': { text: `var [x] = ['L'];`, varScoped: true, statement: true },
  'var-object-default': { text: `var { k: x = 'L' } = {};`, varScoped: true, statement: true },
  'var-shorthand': { text: `var { x } = { x: 'L' };`, varScoped: true, statement: true },
  'let-array': { text: `let [x] = ['L'];` },
  'const-shorthand': { text: `const { x } = { x: 'L' };` },
  'for-var-head': {
    text: `for (var x = 'L'; ; ) { OWN break; }`,
    own: true,
    varScoped: true,
    statement: true,
  },
  'for-let-head': { text: `for (let x = 'L'; ; ) { OWN break; }`, own: true, statement: true },
  'for-var-in': {
    text: 'for (var x in { L: 1 }) { OWN }',
    own: true,
    varScoped: true,
    statement: true,
  },
  'for-let-in': { text: 'for (let x in { L: 1 }) { OWN }', own: true, statement: true },
  'for-var-of': {
    text: `for (var x of ['L']) { OWN }`,
    own: true,
    varScoped: true,
    statement: true,
  },
  'for-const-of': { text: `for (const x of ['L']) { OWN }`, own: true, statement: true },
  'for-var-of-array': {
    text: `for (var [x] of [['L']]) { OWN }`,
    own: true,
    varScoped: true,
    statement: true,
  },
  'for-let-of-reads-own-iterable': { text: 'for (let x of [typeof x]) {}', statement: true },
  'catch-param': { text: `try { throw 'L'; } catch (x) { OWN }`, own: true, statement: true },
  'catch-object': {
    text: `try { throw { x: 'L' }; } catch ({ x }) { OWN }`,
    own: true,
    statement: true,
  },
  'catch-param-var': {
    text: `try { throw 'L'; } catch (x) { var x = 'V'; OWN }`,
    own: true,
    varScoped: true,
    statement: true,
  },
  'function-expression-name': { text: '(function x() { OWN })();', own: true, statement: true },
  'class-expression-name': { text: '(class x { static { OWN } });', own: true, statement: true },
  'class-expression-name-heritage': {
    text: '(class x extends (() => { OWN return Object; })() {});',
    own: true,
    statement: true,
  },
  label: { text: 'x: { OWN }', own: true, statement: true },
};

// Nesting constructs: `INNER` is replaced by the statements holding the declaration.
interface Construct {
  readonly text: string;
  /** No braces: one statement only, no reference beside the declaration. */
  readonly bare?: true;
}
const CONSTRUCTS: Readonly<Record<string, Construct>> = {
  body: { text: 'INNER' },
  block: { text: '{ INNER }' },
  'nested-block': { text: '{ { INNER } }' },
  if: { text: 'if (t) { INNER }' },
  'if-not-taken': { text: 'if (f) { INNER }' },
  else: { text: 'if (f) {} else { INNER }' },
  'if-bare': { text: 'if (t) INNER', bare: true },
  while: { text: 'let i_ = 0; while (i_++ < 1) { INNER }' },
  'do-while': { text: 'do { INNER } while (f);' },
  'for-body': { text: 'for (let i_ = 0; i_ < 1; i_++) { INNER }' },
  'for-of-body': { text: 'for (const i_ of [0]) { INNER }' },
  try: { text: 'try { INNER } finally {}' },
  catch: { text: 'try { throw 0; } catch (e_) { INNER }' },
  finally: { text: 'try {} finally { INNER }' },
  switch: { text: 'switch (1) { case 0: break; case 1: INNER }' },
  label: { text: 'l_: { INNER }' },
  'static-block': { text: 'class K_ { static { INNER } }' },
  arrow: { text: '(() => { INNER })();' },
};

// Enclosing var scopes the case body runs in; `t`/`f` are true/false there.
const ENCLOSING: Readonly<Record<string, string>> = {
  function: 'function f_(t, f) {\nBODY\n}\nf_(true, false);',
  arrow: '((t, f) => {\nBODY\n})(true, false);',
  method: '({ m(t, f) {\nBODY\n} }).m(true, false);',
  generator: '[...(function* (t, f) {\nBODY\n})(true, false)];',
  async: `wait('ID', (async (t, f) => {\nBODY\n})(true, false));`,
  'static-block': '(class { static { const t = true, f = false;\nBODY\n} });',
  'class-field': 'new (class { v_ = ((t, f) => {\nBODY\n})(true, false); })();',
  module: '{ const t = true, f = false;\nBODY\n}',
};

/** Where the reference sits relative to the construct holding the declaration. */
const POSITIONS = [
  'before',
  'inside-before',
  'inside',
  'own',
  'after',
  'closure-after',
  'closure-before',
  'field-after',
] as const;

function scopeCase(
  decl: string,
  construct: string,
  enclosing: string,
  position: (typeof POSITIONS)[number],
  access: string,
): CorpusCase | null {
  const d = DECLS[decl];
  const c = CONSTRUCTS[construct];
  const e = ENCLOSING[enclosing];
  const ref = ACCESS[access];
  if (!d || !c || !e || !ref) return null;
  if (
    enclosing === 'module' &&
    d.varScoped &&
    construct !== 'arrow' &&
    construct !== 'static-block'
  )
    return null;
  if (c.bare && (!d.statement || position === 'inside-before' || position === 'inside'))
    return null;
  if (position === 'own' && !d.own) return null;
  // A write to a function expression's own name: strict code throws, sloppy ignores it — module
  // code strictness (`runtime-js/esm-module-code-sloppy-mode`), not the import.
  if (decl === 'function-expression-name' && position === 'own' && access !== 'read') return null;
  if (construct === 'body' && position === 'inside-before') return null;
  if (construct === 'body' && position === 'inside' && decl !== 'none') return null;
  if (decl === 'none' && position !== 'inside' && position !== 'after') return null;
  const declText = d.text.replace('OWN', position === 'own' ? ref : '');
  const inner = [
    position === 'inside-before' ? ref : '',
    declText,
    position === 'inside' ? ref : '',
  ]
    .filter(Boolean)
    .join(' ');
  const body = [
    position === 'before' ? ref : '',
    position === 'closure-before' ? `const g_ = () => { ${ref} };` : '',
    c.text.replace('INNER', inner),
    position === 'after' ? ref : '',
    position === 'closure-after' ? `(() => { ${ref} })();` : '',
    position === 'closure-before' ? 'g_();' : '',
    position === 'field-after' ? `new (class { v_ = (() => { ${ref} })(); })();` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    family: 'scope',
    axes: { decl, construct, enclosing, position, access },
    code: e.replace('BODY', body),
  };
}

// Parameter forms: `PARAMS` of a function whose body (or a later default) references `x`.
const PARAM_FORMS: Readonly<Record<string, string>> = {
  simple: 'x',
  default: `x = 'D'`,
  object: '{ x }',
  array: '[x]',
  rest: '...x',
  'object-default': `{ k: x = 'D' }`,
  'array-default': `[x = 'D']`,
};
const FUNCTION_KINDS: Readonly<Record<string, string>> = {
  function: 'function f_(PARAMS) { BODY }\nf_(ARG);',
  expression: '(function (PARAMS) { BODY })(ARG);',
  arrow: '((PARAMS) => { BODY })(ARG);',
  method: '({ m(PARAMS) { BODY } }).m(ARG);',
  generator: '[...(function* (PARAMS) { BODY })(ARG)];',
  async: `wait('ID', (async (PARAMS) => { BODY })(ARG));`,
  constructor: 'new (class { constructor(PARAMS) { BODY } })(ARG);',
  setter: '({ set s(PARAMS) { BODY } }).s = ARG;',
};
const PARAM_ARG: Readonly<Record<string, string>> = {
  simple: `'P'`,
  default: 'undefined',
  object: `{ x: 'P' }`,
  array: `['P']`,
  rest: `'P'`,
  'object-default': '{}',
  'array-default': '[]',
};
const PARAM_POSITIONS = [
  'body',
  'body-closure',
  'body-var',
  'earlier-default',
  'later-default',
  'default-vs-body-var',
] as const;

function paramCase(
  kind: string,
  form: string,
  position: (typeof PARAM_POSITIONS)[number],
  access: string,
): CorpusCase | null {
  const fn = FUNCTION_KINDS[kind];
  const param = PARAM_FORMS[form];
  const arg = PARAM_ARG[form];
  const ref = ACCESS[access];
  if (!fn || !param || !arg || !ref) return null;
  const multi = position === 'earlier-default' || position === 'later-default';
  // A setter has exactly one parameter, never a rest one.
  if (kind === 'setter' && (multi || form === 'rest')) return null;
  if (form === 'rest' && position === 'earlier-default') return null;
  // Defaults read through an arrow: the reference stays an expression.
  const inDefault = `a_ = (() => { ${ref} })()`;
  let params = param;
  let body = '';
  let callArg = arg;
  if (position === 'body') body = ref;
  else if (position === 'body-closure') body = `(() => { ${ref} })();`;
  else if (position === 'body-var') body = `var x; ${ref}`;
  else if (position === 'earlier-default') {
    params = `${param}, ${inDefault}`;
  } else if (position === 'later-default') {
    params = `${inDefault}, ${param}`;
    callArg = `undefined, ${arg}`;
  } else {
    // default-vs-body-var: a parameter expression does not see the body's `var x`.
    if (form !== 'simple') return null;
    params = inDefault;
    body = `var x = 'V';`;
    callArg = 'undefined';
  }
  // Destructured / defaulted / rest parameters make `var x` in the body a redeclaration error
  // only for `let`; `var x` beside any parameter is allowed. Arrow, method and setter bodies too.
  return {
    family: 'param',
    axes: { kind, form, position, access },
    code: fn.replace('PARAMS', params).replace('BODY', body).replace('ARG', callArg),
  };
}

// Write family: every access form, no local `x`, across enclosing scopes and constructs.
const WRITE_CONSTRUCTS = ['body', 'block', 'if', 'for-of-body', 'catch', 'switch', 'arrow'];

// ASI: a line without `;`, then a statement starting with the imported name.
const ASI_PREVIOUS: Readonly<Record<string, string>> = {
  number: 'a_ = 1',
  string: `a_ = 'L'`,
  identifier: 'a_ = t_',
  call: 'a_ = String(1)',
  index: 'a_ = [1][0]',
  'object-literal': 'a_ = {}',
  template: 'a_ = `t`',
  regex: 'a_ = /r/',
  'postfix-update': 'a_++',
  'arrow-function': 'a_ = () => {}',
  'let-declaration': 'let b_ = 1',
  'do-while': 'do {} while (f_)',
  'directive-string': `'d'`,
};
const ASI_NEXT: Readonly<Record<string, { text: string; write?: true }>> = {
  member: { text: `x.constructor && rec('ID', 'ok')` },
  bare: { text: `x\nrec('ID', 'ok')` },
  'computed-member': { text: `x['constructor'] && rec('ID', 'ok')` },
  'strict-equal': { text: `x === x && rec('ID', 'ok')` },
  assign: { text: `x = 'W'`, write: true },
  compound: { text: `x += 'W'`, write: true },
  'update-postfix': { text: 'x++', write: true },
  'update-prefix': { text: '++x', write: true },
};
const ASI_LISTS: Readonly<Record<string, string>> = {
  module: 'let a_ID; const t_ID = 1, f_ID = 0;\nBODY',
  block: '{ let a_; const t_ = 1, f_ = 0;\nBODY\n}',
  function: '(function () { let a_; const t_ = 1, f_ = 0;\nBODY\n})();',
  arrow: '(() => { let a_; const t_ = 1, f_ = 0;\nBODY\n})();',
  case: 'switch (1) { case 1: let a_; const t_ = 1, f_ = 0;\nBODY\n}',
  'static-block': '(class { static { let a_; const t_ = 1, f_ = 0;\nBODY\n} });',
  'after-return': '(function () { let a_; const t_ = 1, f_ = 0; if (f_) return\nBODY\n})();',
};

function asiCases(): CorpusCase[] {
  const out: CorpusCase[] = [];
  for (const [list, wrap] of Object.entries(ASI_LISTS))
    for (const [previous, line] of Object.entries(ASI_PREVIOUS))
      for (const [next, n] of Object.entries(ASI_NEXT)) {
        // Module level: reads only (a write would end the chunk), and no `let`/`a_` collisions.
        if (list === 'module' && n.write) continue;
        if (list === 'module' && previous === 'let-declaration') continue;
        // `'d'` before `++x`/`x` is fine anywhere; a directive is only a directive at a body start.
        const prev = list === 'after-return' ? '' : `${line}\n`;
        if (list === 'after-return' && previous !== 'number') continue;
        const body = `${prev}${n.text}${n.write ? `\nrec('ID', 'ok')` : ''}`;
        const code = wrap.replace(
          'BODY',
          list === 'module' ? body.replace(/\b([abtf])_\b/g, '$1_ID') : body,
        );
        out.push({
          family: 'asi',
          axes: { list, previous, next },
          code,
          ...(list === 'module' ? { topLevel: true as const } : {}),
        });
      }
  return out;
}

// Write × value: `V` is what is written (or the destructuring source). Only a single-name target
// of `=`, a logical form or a default names an anonymous function/class; values are iterable for
// array targets, and arrow tails hold rewritten writes to `x` (never called).
const NAME_REC = `static { rec('ID.name', this.name); } static *[Symbol.iterator]() { yield 1; yield 2; yield 3; }`;
const WRITE_VALUE_FORMS: Readonly<Record<string, string>> = {
  assign: 'x = V',
  'logical-and': 'x &&= V',
  'logical-or-skipped': 'x ||= V',
  'logical-nullish-skipped': 'x ??= V',
  compound: 'x += V',
  'array-target-source': '[x] = V',
  'array-targets-around': `[{ set a(v) { rec('ID.a', v); } }.a, x, x] = V`,
  'object-targets-around': `({ name: { set a(v) { rec('ID.a', v); } }.a, x, k: x } = V)`,
  'array-default': '[x = V] = []',
  'object-default': '({ k: x = V } = {})',
  'shorthand-default': '({ x = V } = {})',
  'nested-default': '[{ k: [x = V] }] = [{ k: [] }]',
};
const WRITE_VALUES: Readonly<Record<string, string>> = {
  'anonymous-class': `class { ${NAME_REC} }`,
  'parenthesized-class': `(class { ${NAME_REC} })`,
  'named-class': `class N_ { ${NAME_REC} }`,
  'anonymous-function': 'function () { return x; }',
  'arrow-update-tail': '() => ++x',
  'arrow-compound-tail': `() => x += 'T'`,
  'arrow-logical-tail': `() => x ||= 'T'`,
  'async-arrow-await-tail': 'async () => x += await 1',
  'arrow-read-tail': '() => x',
};

function writeValueCases(): CorpusCase[] {
  const out: CorpusCase[] = [];
  for (const [form, write] of Object.entries(WRITE_VALUE_FORMS))
    for (const [value, v] of Object.entries(WRITE_VALUES))
      out.push({
        family: 'write-value',
        axes: { form, value },
        code: `rec('ID', (${write.replace('V', v)}, typeof x));`,
      });
  return out;
}

// Receiver: an imported function called with no receiver (`this` undefined, or the callee's own
// binding), a member call through it keeps its object. Each module exports `f` as `x`, `default`
// and `'x y'`, with `f.x = f`; `desc` names the receiver. An ESM function without its own
// `'use strict'` is out: rifty compiles module code sloppy (`runtime-js/esm-module-code-sloppy-mode`).
const DESC = `const desc = (t) => t === undefined ? 'undefined' : t === globalThis ? 'global' : typeof t === 'function' ? 'function' : Object.prototype.toString.call(t);`;
const CJS_EXPORTS = `module.exports = f;\nmodule.exports.x = f;\nmodule.exports['x y'] = f;`;
const CALLEES: Readonly<Record<string, string>> = {
  'esm-strict.mjs': `${DESC}\nfunction f() { 'use strict'; return desc(this); }\nf.x = f;\nexport { f as x, f as default, f as 'x y' };`,
  'esm-class-static.mjs': `${DESC}\nconst f = class { static m() { return desc(this); } }.m;\nf.x = f;\nexport { f as x, f as default, f as 'x y' };`,
  'esm-bound.mjs': `${DESC}\nconst f = function () { return desc(this); }.bind({ [Symbol.toStringTag]: 'Bound' });\nf.x = f;\nexport { f as x, f as default, f as 'x y' };`,
  'cjs-strict.cjs': `'use strict';\n${DESC}\nfunction f() { return desc(this); }\n${CJS_EXPORTS}`,
  'cjs-sloppy.cjs': `${DESC}\nfunction f() { return desc(this); }\n${CJS_EXPORTS}`,
  'cjs-arrow.cjs': `${DESC}\nconst f = () => desc(this);\n${CJS_EXPORTS}`,
  // TypeScript's re-export shape: a getter per name, `default` is `exports` itself.
  'cjs-getter.cjs': `'use strict';\n${DESC}\nfunction f() { return desc(this); }\nf.x = f;\nObject.defineProperty(exports, 'x', { enumerable: true, get: function () { return f; } });\nObject.defineProperty(exports, 'x y', { enumerable: true, get: function () { return f; } });`,
};
const CALL_FORMS: Readonly<Record<string, string>> = {
  call: 'F()',
  'parenthesized-call': '(F)()',
  'optional-call': 'F?.()',
  tag: 'F`t`',
  new: 'typeof new F()',
  'member-call': 'F.x()',
};

function receiverCases(): CorpusCase[] {
  const out: CorpusCase[] = [];
  for (const file of Object.keys(CALLEES))
    for (const form of [...Object.keys(CALL_FORMS), 'statement-after-no-semicolon']) {
      const local = `F_${file.replace(/\W/g, '_')}`;
      const call = CALL_FORMS[form]?.replaceAll('F', local);
      const code = call
        ? `try { rec('ID', ${call}); } catch (e) { errNamed('ID', e); }`
        : `try {\nlet a_ = 0\n${local}()\nrec('ID', 'ok');\n} catch (e) { errNamed('ID', e); }`;
      const callee = file.replace(/\.[mc]js$/, '');
      out.push({
        family: 'receiver',
        axes: { callee, form },
        code,
        extraImport: { local, from: `./${file}` },
      });
    }
  // A local named `__proto__`: shorthand `{ __proto__ }` is an own property, not the prototype.
  out.push({
    family: 'receiver',
    axes: { callee: 'proto-local', form: 'shorthand' },
    code: `const o_ = { __proto__ }; rec('ID', Object.keys(o_).join() + ' ' + (Object.getPrototypeOf(o_) === Object.prototype));`,
    extraImport: { local: '__proto__', from: './x.mjs' },
  });
  return out;
}

// Seed: the forms the backlog table measured (2026-12-09), `n` read as `x`. Out of this corpus:
// `arguments` mapping and a namespace member write (module code strictness,
// `runtime-js/esm-module-code-sloppy-mode`), parse errors (`module-compile-error-node-syntax-error`),
// a top-level write's fatal report (isolate-host `esm-files-rows.ts`).
const SEED_OUT = `const out = (k, fn) => { try { rec('ID.' + k, fn()); } catch (e) { err('ID.' + k, e); } };`;
const SEED: Readonly<Record<string, string>> = {
  'var in nested block, read after': `function f() { { var x = 1; } return x; } out('r', f);`,
  'var in if-branch not taken, read': `function f(c) { if (c) { var x = 1; } return x; } out('r', () => f(0));`,
  'var in if-branch, write in else': `function f(c) { if (c) { var x = 1; } else x = 2; return x; } out('r', () => f(0));`,
  'namespace: var in if-branch, write in else (react-pdf)': `function f(c) { if (c) { var x = function () {}; } else x = {}; return typeof x; } out('r', () => f(0)); out('ns', () => typeof x.x);`,
  'namespace: var in if-branch not taken, read': `function f(c) { if (c) { var x = 1; } return typeof x; } out('r', () => f(0));`,
  'var in for head': `function f() { for (var x = 0; x < 2; x++); return x; } out('r', f);`,
  'for (var … in)': `function f() { for (var x in { a: 1 }); return x; } out('r', f);`,
  'for (var … of)': `function f() { for (var x of [7]); return x; } out('r', f);`,
  'for (var [x] of …) destructuring': `function f() { for (var [x] of [[23]]); return x; } out('r', f);`,
  'var in while body': `function f() { let i = 0; while (i++ < 1) { var x = 3; } return x; } out('r', f);`,
  'var in switch case, write in default': `function f(k) { switch (k) { case 1: var x = 4; break; default: x = 5; } return x; } out('r', () => f(2));`,
  'var in try block': `function f() { try { var x = 6; } finally {} return x; } out('r', f);`,
  'var in catch block': `function f() { try { throw 0; } catch (e) { var x = 7; } return x; } out('r', f);`,
  'var in finally block': `function f() { try {} finally { var x = 8; } return x; } out('r', f);`,
  'var after its use (hoisting), read': `function f() { const a = x; var x = 9; return a + ',' + x; } out('r', f);`,
  'var after its use (hoisting), write': `function f() { x = 10; return x; var x; } out('r', f); out('import', () => x);`,
  'function declaration in a block, read outside (strict: block-scoped)': `function f() { { function x() { return 11; } } return typeof x; } out('r', f);`,
  'function declaration in a block, call inside': `function f() { { function x() { return 11; } return x(); } } out('r', f);`,
  'function declaration hoisted in its function': `function f() { return x(); function x() { return 12; } } out('r', f);`,
  'catch parameter': `function f() { try { throw 13; } catch (x) { return x; } } out('r', f);`,
  'catch parameter, destructured': `function f() { try { throw { x: 14 }; } catch ({ x }) { return x; } } out('r', f);`,
  'class declaration': `function f() { class x { static v = 15; } return x.v; } out('r', f);`,
  'class declaration in a block, read outside': `function f() { { class x {} } return typeof x; } out('r', f);`,
  'class expression inner name': `const C = class x { m() { return typeof x; } }; out('r', () => new C().m());`,
  'named function expression own name': `const g = function x() { return typeof x; }; out('r', g);`,
  parameter: `function f(x) { return x; } out('r', () => f(18));`,
  'default parameter reads a later parameter (TDZ)': `function f(a = x, x = 19) { return a; } out('r', () => f());`,
  'default parameter vs body var (separate scopes)': `function f(a = x) { var x = 1; return a + ',' + x; } out('r', () => f());`,
  'arrow default parameter': `const f = (x = 36) => x; out('r', () => f());`,
  'destructured parameter': `function f({ x }) { return x; } out('r', () => f({ x: 20 }));`,
  'rest parameter': `function f(...x) { return x.length; } out('r', () => f(1, 2));`,
  'var array destructuring in block': `function f() { { var [x] = [21]; } return x; } out('r', f);`,
  'var object pattern with default in block': `function f() { { var { a: x = 39 } = {}; } return x; } out('r', f);`,
  'let destructuring in block, read outside': `function f() { { let { x } = { x: 22 }; } return x; } out('r', f);`,
  'const in a block, read outside': `function f() { { const x = 40; } return x; } out('r', f);`,
  'let in for-of head, read outside': `function f() { for (let x of [24]); return x; } out('r', f);`,
  'label of the same name': `function f() { x: for (;;) { break x; } return x; } out('r', f);`,
  'let in a block, TDZ typeof': `function f() { { const t = typeof x; let x; return t; } } out('r', f);`,
  'nested arrow reads a block var of its function': `function f(c) { if (c) { var x = 27; } return (() => x)(); } out('r', () => f(0));`,
  'nested arrow: var in block in the arrow': `const f = () => { { var x = 26; } return x; }; out('r', f);`,
  'nested function: inner var in block, outer read': `function f() { function g() { { var x = 32; } return x; } return g() + ',' + typeof x; } out('r', f);`,
  'object method: var in block': `const o = { m() { { var x = 28; } return x; } }; out('r', () => o.m());`,
  'class field initializer: var in block': `class K { v = (() => { { var x = 30; } return x; })(); } out('r', () => new K().v);`,
  'class static block: var in block': `class K { static v; static { { var x = 31; } K.v = x; } } out('r', () => K.v);`,
  'generator: var in block': `function* g() { { var x = 35; } yield x; } out('r', () => g().next().value);`,
  'async function: var in block': `async function f() { { var x = 37; } return x; } wait('ID', f().then((v) => rec('ID.async', v)));`,
  '= (named)': `out('r', () => { x = 5; return 'no throw'; }); out('import', () => x);`,
  '= (namespace binding)': `out('r', () => { x = {}; return 'no throw'; }); out('import', () => typeof x);`,
  'compound +=': `out('r', () => { x += '!'; return 'no throw'; }); out('import', () => x);`,
  '||= on a truthy import (no write)': `out('r', () => { x ||= 'y'; return 'no throw'; }); out('import', () => x);`,
  '??= on a non-nullish import (no write)': `out('r', () => { x ??= 'y'; return 'no throw'; }); out('import', () => x);`,
  '&&= (writes)': `out('r', () => { x &&= 'y'; return 'no throw'; }); out('import', () => x);`,
  '++ postfix': `out('r', () => { x++; return 'no throw'; }); out('import', () => x);`,
  '-- prefix': `out('r', () => { --x; return 'no throw'; }); out('import', () => x);`,
  'array destructuring target': `out('r', () => { [x] = [5]; return 'no throw'; }); out('import', () => x);`,
  'object destructuring target': `out('r', () => { ({ a: x } = { a: 5 }); return 'no throw'; }); out('import', () => x);`,
  'for (… of) target': `out('r', () => { for (x of [5]); return 'no throw'; }); out('import', () => x);`,
  'for (… in) target': `out('r', () => { for (x in { k: 1 }); return 'no throw'; }); out('import', () => x);`,
  'write inside a nested function': `function f() { x = 5; } out('r', () => { f(); return 'no throw'; }); out('import', () => x);`,
  // A local spelled with escapes is the name it decodes to: it must not capture a generated one.
  'escaped locals spelling generated names, then a write': String.raw`function f() { let __rifty\u004fbject, \u005f_slots, __import\u{53}tatic; x = 5; return 'no throw'; } out('r', f); out('import', () => x);`,
};

// Context: the reference inside an expression (no local `x`). `E` is the access expression;
// contexts that take only a unary/member operand hold reads only.
const CONTEXT_ACCESS: Readonly<Record<string, string>> = {
  read: 'x',
  assign: `x = 'W'`,
  compound: `x += '+'`,
  'update-postfix': 'x++',
  'update-prefix': '++x',
  'logical-and': `x &&= 'W'`,
  'logical-nullish': `x ??= 'W'`,
  'array-target': `[x] = ['W']`,
  'shorthand-target': `({ x } = { x: 'W' })`,
};
const CONTEXTS: Readonly<Record<string, { text: string; readOnly?: true }>> = {
  argument: { text: `rec('ID', E);` },
  'arrow-concise': { text: `rec('ID', (() => E)());` },
  conditional: { text: `rec('ID', 1 ? E : 0);` },
  comma: { text: `rec('ID', (0, E));` },
  template: { text: 'rec(`ID`, `${E}`);' },
  array: { text: `rec('ID', [E][0]);` },
  spread: { text: `rec('ID', [...[E]][0]);` },
  'object-value': { text: `rec('ID', ({ k: E }).k);` },
  'computed-key': { text: `rec('ID', Object.keys({ [E]: 1 })[0]);` },
  'class-computed-key': {
    text: `rec('ID', Object.getOwnPropertyNames(class { static [E]() {} })[3]);`,
  },
  'class-field': { text: `rec('ID', new (class { v = E; })().v);` },
  'default-param': { text: `rec('ID', ((a = E) => a)());` },
  'destructuring-default': { text: `rec('ID', (({ a = E }) => a)({}));` },
  'for-update': {
    text: `rec('ID', (() => { for (let i = 0; i < 1; i++, E); return 'loop'; })());`,
  },
  'expression-statement': { text: `E\nrec('ID', 'statement');` },
  yield: { text: `rec('ID', (function* () { return yield E; })().next().value);` },
  await: { text: `wait('ID', (async () => rec('ID', await (E)))());` },
  typeof: { text: `rec('ID', typeof x);`, readOnly: true },
  member: { text: `rec('ID', x.length);`, readOnly: true },
  'computed-member': { text: `rec('ID', x['length']);`, readOnly: true },
  'optional-member': { text: `rec('ID', x?.length);`, readOnly: true },
  'method-call': {
    text: `try { rec('ID', x.toString()); } catch (e) { errNamed('ID', e); }`,
    readOnly: true,
  },
  callee: { text: `try { rec('ID', x()); } catch (e) { errNamed('ID', e); }`, readOnly: true },
  'optional-call': {
    text: `try { rec('ID', x?.()); } catch (e) { errNamed('ID', e); }`,
    readOnly: true,
  },
  'template-tag': {
    text: 'try { rec(`ID`, x`t`); } catch (e) { errNamed(`ID`, e); }',
    readOnly: true,
  },
  new: { text: `try { rec('ID', new x()); } catch (e) { errNamed('ID', e); }`, readOnly: true },
  in: { text: `rec('ID', 'length' in Object(x));`, readOnly: true },
  instanceof: { text: `rec('ID', x instanceof Object);`, readOnly: true },
  'class-extends': { text: `rec('ID', typeof class extends x {});`, readOnly: true },
  'export-like-object-key': { text: `rec('ID', ({ x: 'K' }).x);`, readOnly: true },
  'object-method-name': { text: `rec('ID', ({ x() { return 'M'; } }).x());`, readOnly: true },
  'getter-name': { text: `rec('ID', ({ get x() { return 'G'; } }).x);`, readOnly: true },
  'class-field-name': { text: `rec('ID', new (class { x = 'F'; })().x);`, readOnly: true },
  'class-method-name': {
    text: `rec('ID', (class { static x() { return 'S'; } }).x());`,
    readOnly: true,
  },
  'member-property': { text: `rec('ID', ({ x: 'P' }).x);`, readOnly: true },
  'optional-property': { text: `rec('ID', ({ x: 'O' })?.x);`, readOnly: true },
  'private-name': {
    text: `rec('ID', new (class { #x = 'H'; g() { return this.#x; } })().g());`,
    readOnly: true,
  },
};

function contextCases(): CorpusCase[] {
  const out: CorpusCase[] = [];
  for (const [context, c] of Object.entries(CONTEXTS))
    for (const [access, e] of Object.entries(CONTEXT_ACCESS)) {
      if (c.readOnly && access !== 'read') continue;
      out.push({ family: 'context', axes: { context, access }, code: c.text.replace('E', e) });
    }
  return out;
}

// TDZ: every access while the imported module is still evaluating (an import cycle).
function tdzCases(): CorpusCase[] {
  return Object.entries(ACCESS).map(([access, ref]) => ({
    family: 'tdz' as const,
    axes: { access },
    code: ref,
    tdz: true as const,
  }));
}

// Nesting construct axis: each construct inside a function, and a block (or the body) inside
// every other var scope.
const NESTS: readonly (readonly [construct: string, enclosing: string])[] = [
  ...Object.keys(CONSTRUCTS).map((c) => [c, 'function'] as const),
  ...Object.keys(ENCLOSING)
    .filter((e) => e !== 'function')
    .flatMap((e) => [['body', e] as const, ['block', e] as const]),
];

function buildCorpus(): CorpusCase[] {
  const out: CorpusCase[] = [];
  for (const decl of Object.keys(DECLS))
    for (const [construct, enclosing] of NESTS)
      for (const position of POSITIONS)
        for (const access of SCOPE_ACCESS) {
          const c = scopeCase(decl, construct, enclosing, position, access);
          if (c) out.push(c);
        }
  for (const kind of Object.keys(FUNCTION_KINDS))
    for (const form of Object.keys(PARAM_FORMS))
      for (const position of PARAM_POSITIONS)
        for (const access of SCOPE_ACCESS) {
          const c = paramCase(kind, form, position, access);
          if (c) out.push(c);
        }
  for (const access of Object.keys(ACCESS))
    for (const enclosing of Object.keys(ENCLOSING))
      for (const construct of WRITE_CONSTRUCTS) {
        const c = scopeCase('none', construct, enclosing, 'inside', access);
        if (c) out.push({ ...c, family: 'write', axes: { access, enclosing, construct } });
      }
  out.push(
    ...contextCases(),
    ...tdzCases(),
    ...asiCases(),
    ...writeValueCases(),
    ...receiverCases(),
  );
  for (const [form, body] of Object.entries(SEED))
    out.push({ family: 'seed', axes: { form }, code: `${SEED_OUT}\n${body}` });
  return out;
}

export const CORPUS: readonly CorpusCase[] = buildCorpus();

export const label = (c: CorpusCase): string => `${c.family}:${Object.values(c.axes).join('/')}`;

/**
 * The smallest prefix-greedy subset holding every value of every axis of every family at least
 * once (with every import kind, as all cases run under all of them).
 */
export function axisCover(cases: readonly CorpusCase[]): CorpusCase[] {
  const seen = new Set<string>();
  const picked: CorpusCase[] = [];
  const keys = (c: CorpusCase) => Object.entries(c.axes).map(([k, v]) => `${c.family}.${k}=${v}`);
  // Pick the case adding most unseen values until none adds any.
  const left = [...cases];
  for (;;) {
    let best = -1;
    let gain = 0;
    for (let i = 0; i < left.length; i++) {
      const g = keys(left[i] as CorpusCase).filter((k) => !seen.has(k)).length;
      if (g > gain) {
        gain = g;
        best = i;
      }
    }
    if (best < 0) return picked;
    const [c] = left.splice(best, 1) as [CorpusCase];
    for (const k of keys(c)) seen.add(k);
    picked.push(c);
  }
}

const IMPORT_LINE: Readonly<Record<ImportKind, string>> = {
  named: `import { x } from './x.mjs';`,
  default: `import x from './x.mjs';`,
  namespace: `import * as x from './x.mjs';`,
  aliased: `import { 'x y' as x } from './x.mjs';`,
};
const importLine = (kind: ImportKind, local: string, from: string): string =>
  ({
    named: `import { x as ${local} } from '${from}';`,
    default: `import ${local} from '${from}';`,
    namespace: `import * as ${local} from '${from}';`,
    aliased: `import { 'x y' as ${local} } from '${from}';`,
  })[kind];

const X_MODULE = `export const x = 'IMPORT';\nexport default 'DEFAULT';\nconst aliased = 'ALIASED';\nexport { aliased as 'x y' };\n`;

// Rows sorted at print: async cases settle in microtask order, which the corpus does not compare.
const REC_MODULE = `import * as X from './x.mjs';
const rows = [];
const pending = [];
const show = (v) => v === X ? 'NAMESPACE' : typeof v === 'function' ? 'function ' + v.name : Array.isArray(v) ? '[' + v.map(show).join(',') + ']' : v !== null && typeof v === 'object' ? 'object' : String(v);
export const rec = (id, v) => { rows.push(id + ' ' + show(v)); };
export const err = (id, e, named) => {
  let m = e instanceof Error ? e.constructor.name + ': ' + String(e.message).split('\\n')[0] : 'non-error ' + String(e);
  if (named) m = m.replace(/^(ReferenceError: Cannot access ')[^']*(' before initialization)$/, '$1<import>$2').replace(/^(TypeError: ).+?( is not a (?:function|constructor))$/, '$1<callee>$2');
  rows.push(id + ' !' + m);
};
// The binding name in V8's message: Node's is the importer's local name, rifty's comes from the
// rewrite (backlog runtime-js/esm-import-binding-message-names; TDZ: runtime-js/esm-module-job-graph-parity).
export const errNamed = (id, e) => err(id, e, true);
export const wait = (id, p) => { pending.push(p.then(() => {}, (e) => err(id, e))); };
export async function report() {
  await Promise.all(pending);
  return rows.sort().join('\\n');
}
`;

export interface CorpusFiles {
  readonly files: Readonly<Record<string, string>>;
  /** `.mjs` entry: its own chunk, then the others by `import()`, one after another. */
  readonly mjsEntry: string;
  /** `.cjs` entry: every chunk by `require(esm)`. */
  readonly cjsEntry: string;
}

/** Chunk modules: per import kind, `perChunk` cases each; rows are `<kind><n> <label> <value>`. */
export function corpusFiles(cases: readonly CorpusCase[], perChunk = 400): CorpusFiles {
  const files: Record<string, string> = { 'x.mjs': X_MODULE, 'rec.mjs': REC_MODULE, ...CALLEES };
  const chunks: string[] = [];
  const header = `import { rec, err, errNamed, wait, report } from './rec.mjs';\n`;
  const tdz = cases.flatMap((c, i) => (c.tdz ? [[c, i] as const] : []));
  for (const kind of IMPORT_KINDS) {
    // Imported by `tdz-<kind>.mjs`, whose `probe` it calls before its own bindings exist.
    files[`tdz-src-${kind}.mjs`] =
      `import { probe } from './tdz-${kind}.mjs';\nprobe();\nexport let x = 'IMPORT';\nlet d = 'DEFAULT';\nexport { d as default };\nlet a = 'ALIASED';\nexport { a as 'x y' };\n`;
    files[`tdz-${kind}.mjs`] =
      `${header}${IMPORT_LINE[kind].replace('./x.mjs', `./tdz-src-${kind}.mjs`)}
export function probe() {
${tdz
  .map(([c, i]) => {
    const id = `${kind}${String(i).padStart(5, '0')}|${label(c)}`;
    return `try { ${c.code.replaceAll("'ID", `'${id}`)} } catch (e) { errNamed('${id}', e); }`;
  })
  .join('\n')}
}
`;
  }
  const kept = cases.filter((c) => !c.tdz);
  const index = new Map(cases.map((c, i) => [c, i]));
  for (const kind of IMPORT_KINDS) {
    for (let at = 0; at < kept.length; at += perChunk) {
      const parts: string[] = [];
      const imports = new Set([IMPORT_LINE[kind]]);
      for (const c of kept.slice(at, at + perChunk)) {
        if (c.extraImport) imports.add(importLine(kind, c.extraImport.local, c.extraImport.from));
        const n = index.get(c) ?? -1;
        const id = `${kind}${String(n).padStart(5, '0')}|${label(c)}`;
        const code = c.code
          .replaceAll("'ID", `'${id}`)
          .replaceAll('`ID', `\`${id}`)
          .replaceAll('_ID', `_${n}`);
        parts.push(c.topLevel ? code : `try {\n${code}\n} catch (e) { err('${id}', e); }`);
      }
      const name = `c-${kind}-${chunks.length}.mjs`;
      files[name] = `${[...imports].join('\n')}\n${header}${parts.join('\n')}\n`;
      chunks.push(name);
    }
  }
  if (tdz.length > 0) chunks.push(...IMPORT_KINDS.map((kind) => `tdz-${kind}.mjs`));
  const [first, ...rest] = chunks;
  // No top-level await in the entry: on main a module awaiting at top level holds every graph that
  // shares a module with it (PR #732), which would stop the first `import()` here.
  const mjsEntry = `${(first && files[first]) ?? ''}
${JSON.stringify(rest)}
  .reduce((p, f) => p.then(() => import('./' + f).catch((e) => err(f, e))), Promise.resolve())
  .then(report)
  .then((text) => console.log(text));
`;
  const cjsEntry = `const { err, report } = require('./rec.mjs');
for (const f of ${JSON.stringify(chunks)}) {
  try { require('./' + f); } catch (e) { err(f, e); }
}
report().then((text) => console.log(text));
`;
  return { files, mjsEntry, cjsEntry };
}
