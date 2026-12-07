import type { ParityCase } from '../../src/types.ts';

// ADR-0171 §Corrections 2026-12-07: import() in Function-built code resolves from the module
// whose code calls the constructor (Node: the top frame's script), wherever the function is
// later called. Each source text is unique: V8's eval cache keys Function bodies by text, not
// caller. Passed/aliased constructors: conformance function-identity-ceilings.

const body = (tag: string): string => `return import('./x.mjs').then((m) => m.default) // ${tag}`;

/**
 * One row per routed form, keyed by its name in `ROUTED_FORMS`
 * (runtime-js `function-construct-sites.ts`; conformance `function-routed-forms` holds the two
 * lists equal): the expression module `a` writes, building a function from a source text in
 * place. Each runs in a CJS and an ES module; Node answers `a-dir` for every row.
 */
export const ROUTED_FORM_ROWS: Readonly<Record<string, (tag: string) => string>> = {
  'Reflect.construct(Function, …)': (t) => `Reflect.construct(Function, [${q(t)}])`,
  'Reflect.apply(Function, …)': (t) => `Reflect.apply(Function, null, [${q(t)}])`,
  'Function.bind(…).call(…)': (t) => `Function.bind(null).call(null, ${q(t)})`,
  'Function.bind(…).apply(…)': (t) => `Function.bind(null).apply(null, [${q(t)}])`,
  'Function.bind(…)(…)': (t) => `Function.bind(null, ${q(t)})()`,
  'new (Function.bind(…))(…)': (t) => `new (Function.bind(null, ${q(t)}))()`,
  'Function.call(…)': (t) => `Function.call(null, ${q(t)})`,
  'Function.apply(…)': (t) => `Function.apply(null, [${q(t)}])`,
  'Function`…`': (t) => `Function\`${body(t)}\``,
  'new Function(…)': (t) => `new Function(${q(t)})`,
  'Function?.(…)': (t) => `Function?.(${q(t)})`,
  'Function(…)': (t) => `Function(${q(t)})`,
};

function q(tag: string): string {
  return JSON.stringify(body(tag));
}

const forms = (kind: string): string =>
  Object.entries(ROUTED_FORM_ROWS)
    .map(([name, row], i) => `  ${JSON.stringify(name)}: () => ${row(`${kind}-${i}`)},`)
    .join('\n');

const c: ParityCase = {
  setup: {
    files: {
      'x.mjs': "export default 'main-dir';\n",
      'a/x.mjs': "export default 'a-dir';\n",
      'a/forms.cjs': `module.exports = {\n${forms('cjs')}\n};\n`,
      'a/forms.mjs': `export const forms = {\n${forms('esm')}\n};\n`,
      'a/mod.cjs': `
        exports.top = new Function(${q('a-top')});
        exports.build = (src) => new Function(src);
      `,
    },
  },
  code: `
    let n = 0;
    const src = () => "return import('./x.mjs').then((m) => m.default) // " + n++;
    const rows = [];
    const show = (k, f) => rows.push(Promise.resolve().then(f).then((v) => [k, v], (e) => [k, 'ERR ' + (e && (e.code || e.name))]));
    const a = require('./a/mod.cjs');
    show('cjsTopCalledHere', () => a.top());
    show('cjsBuildInA', () => a.build(src())());
    show('own', () => new Function(src())());
    for (const [name, make] of Object.entries(require('./a/forms.cjs'))) show('cjs ' + name, () => make()());
    show('esm', () => import('./a/forms.mjs').then((m) =>
      Promise.all(Object.entries(m.forms).map(([name, make]) => Promise.resolve().then(() => make()).then((f) => f()).then((v) => [name, v], (e) => [name, 'ERR ' + (e && (e.code || e.name))])))));
    Promise.all(rows).then((r) => console.log(JSON.stringify(r)));
  `,
};

export default c;
