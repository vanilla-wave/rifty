import type { ParityCase } from '../../src/types.ts';

// ADR-0171 §Corrections 2026-12-07: import() in Function-built code resolves from the module
// whose code calls the constructor (Node: the top frame's script), wherever the function is
// later called. Each source text is unique: V8's eval cache keys Function bodies by text, not
// caller. Passed/aliased constructors: conformance function-identity-ceilings.
const imp = (tag: string): string => `"return import('./x.mjs').then((m) => m.default) // ${tag}"`;
const c: ParityCase = {
  setup: {
    files: {
      'x.mjs': "export default 'main-dir';\n",
      'a/x.mjs': "export default 'a-dir';\n",
      'a/mod.cjs': `
        exports.top = new Function(${imp('a-top')});
        exports.build = (src) => new Function(src);
        exports.call = () => Function.call(null, ${imp('a-call')});
        exports.reflect = () => Reflect.construct(Function, [${imp('a-reflect')}]);
        exports.optional = () => Function?.(${imp('a-optional')});
      `,
      'a/mod.mjs': `
        export const top = new Function(${imp('am-top')});
        export const build = (src) => new Function(src);
        export const apply = () => Function.apply(null, [${imp('am-apply')}]);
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
    show('cjsCallInA', () => a.call()());
    show('cjsReflectInA', () => a.reflect()());
    show('cjsOptionalInA', () => a.optional()());
    show('own', () => new Function(src())());
    show('ownCall', () => Function.bind(null, src())()());
    show('esm', () => import('./a/mod.mjs').then((m) => Promise.all([m.top(), m.build(src())(), m.apply()()])));
    Promise.all(rows).then((r) => console.log(JSON.stringify(r)));
  `,
};

export default c;
