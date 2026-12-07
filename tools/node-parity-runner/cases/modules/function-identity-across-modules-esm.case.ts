import type { ParityCase } from '../../src/types.ts';

// ADR-0171 §Corrections 2026-12-07: one `Function` across ES modules and CommonJS.
const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      'a/tag.mjs': `
        export const F = Function;
        export const list = [Function];
        export const made = new Function('return 1');
        export const isFn = (v) => v instanceof Function;
      `,
      'a/tag.cjs': 'module.exports = { F: Function, list: [Function] };\n',
    },
  },
  code: `
    import { F, list, made, isFn } from './a/tag.mjs';
    import cjs from './a/tag.cjs';
    const out = [];
    out.push(['esm', F === Function, list[0] === Function, new Map([[F, 1]]).get(Function)]);
    out.push(['cjs', cjs.F === Function, cjs.F === F, cjs.list[0] === list[0]]);
    out.push(['instanceof', (() => 1) instanceof F, isFn(async () => 1), made instanceof cjs.F]);
    out.push(['passedNoImport', new F('return 7')(), new cjs.F('a', 'return a')(8)]);
    try { Function.foo(); } catch (e) { out.push(['message', e.message]); }
    console.log(JSON.stringify(out));
  `,
};

export default c;
