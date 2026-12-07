import type { ParityCase } from '../../src/types.ts';

// ADR-0171 §Corrections 2026-12-07: one `Function` across modules (pdf-lib's `[Function]`
// type tag). Declared gaps (`fn.constructor`, `globalThis.Function`): conformance
// function-identity-ceilings.
const c: ParityCase = {
  setup: {
    files: {
      'a/tag.cjs': `
        module.exports = {
          list: [Function],
          F: Function,
          shorthand: { Function },
          isFn: (v) => v instanceof Function,
          made: new Function('a', 'return a + 1'),
          viaCall: Function.call(null, 'return 2'),
          viaReflect: Reflect.construct(Function, ['return 3']),
          self: Function.valueOf(),
        };
      `,
      'b/check.cjs': `
        const a = require('../a/tag.cjs');
        module.exports = { same: a.F === Function, tag: a.list.indexOf(Function) };
      `,
    },
  },
  code: `
    const a = require('./a/tag.cjs');
    const out = [];
    out.push(['listTag', a.list[0] === Function, a.list.includes(Function)]);
    out.push(['F', a.F === Function, a.shorthand.Function === Function]);
    out.push(['instanceofForeignRhs', (() => 1) instanceof a.F, {} instanceof a.F]);
    out.push(['foreignIsFn', a.isFn(function () {}), a.isFn(class {})]);
    out.push(['mapKey', new Map([[a.F, 'fn']]).get(Function), new Set([Function, a.F]).size]);
    out.push(['made', a.made(1), a.viaCall(), a.viaReflect(), a.made instanceof Function]);
    out.push(['passedNoImport', new a.F('x', 'return x * 2')(4), a.F('return 5')()]);
    out.push(['shape', a.F.name, a.F.length, Object.getPrototypeOf(a.F) === Function.prototype]);
    out.push(['sibling', require('./b/check.cjs')]);
    out.push(['member', a.self === Function, Function.valueOf() === Function]);
    const message = (f) => { try { f(); } catch (e) { return e.message; } };
    out.push(['message', message(() => Function.foo()), message(() => new Function.foo())]);
    console.log(JSON.stringify(out));
  `,
};

export default c;
