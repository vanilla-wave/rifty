/**
 * The reference producer (`esm-import-references.ts`) only replaces source text: no zero-length
 * edit, so none can meet another producer's at one offset (declaration plan, await-site markers)
 * in an order nobody owns. Every rewrite it makes, on a module holding each of them.
 */
import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import { type EsmAstEdit, planEsmDeclarations } from './esm-declaration-plan.ts';
import { collectImportReferenceRewrites } from './esm-import-references.ts';

const HELPERS = {
  dynamicImport: '__import',
  importStatic: '__importStatic',
  slots: '__slots',
  rebuildExports: '__rebuildExports',
  importMeta: 'import_meta',
  importMetaUrl: '__importMetaUrl',
  metaDirname: '__metaDirname',
  metaFilename: '__metaFilename',
  metaMain: '__metaMain',
  assetPath: '__assetPath',
  metaResolve: '__metaResolve',
  runtimeObject: '__riftyObject',
  topLevelAwait: '__tla',
};

const IMPORTS = `import x, { y, 'z w' as z, __proto__ } from './a.mjs';\nimport * as n from './b.mjs';\n`;

/** One body per rewrite site: reads, every write form, shorthands, calls, meta, declarations. */
const BODIES = [
  'x; y; z; n; x.p; n.y; x[y]; `${x}`; x?.p; typeof x;',
  'a = x\nx\n(y)\n[z]',
  "x = 1; x += 1; x++; --y; x &&= 1; x ||= 1; x ??= 1; n = 1; n++; n += '';",
  '[x, ...y] = []; ({ x, y = 1, k: z, ...n } = {}); [x = y] = []; ({ x = () => x } = {});',
  'for (x of []); for (y in {}); for ([x] of []); for ({ y } of []);',
  '({ x, y, __proto__ }); ({ [x]: y, x() {}, get y() { return z; } });',
  'x(); x`t`; x?.(); new x(); (x)(); n.y(); y?.p(); eval(x); eval(`${y}`);',
  'import.meta.url; import(x); import(`./${y}.mjs`);',
  'class C extends x { [y] = z; static { x; } m(a = x) { return y; } }',
  'export default x++;',
  'export default (0, x = class {});',
  'export const f = () => x++\nexport function g() { return y = z; }\nexport class K { s = x; }',
  'export { x, y as yy, n };\nexport * from "./c.mjs";\nexport { q } from "./d.mjs";\nx;',
  'await x; for await (const a of [x]) y += await 0; await (x = y);',
  'function f(a = x, { b = y } = z) { var x; return a + b; } let w = () => ({ x } = {});',
  'switch (x) { case y: z++; } try { x = 1; } catch ({ y = x }) { z = y; }',
];

describe('collectImportReferenceRewrites', () => {
  for (const body of BODIES) {
    it(`replaces source text only: ${body.slice(0, 60)}`, () => {
      const source = IMPORTS + body;
      const program = parse(source, {
        ecmaVersion: 'latest',
        sourceType: 'module',
        allowAwaitOutsideFunction: true,
      });
      let names = 0;
      const plan = planEsmDeclarations(program, source, HELPERS, (base) => `${base}_${names++}`);
      const edits: EsmAstEdit[] = plan.edits;
      const before = edits.length;
      collectImportReferenceRewrites(program, source, plan.importedBindings, edits, HELPERS);
      const references = edits.slice(before);
      expect(references.length).toBeGreaterThan(0);
      for (const edit of references)
        expect(edit.end, JSON.stringify(edit)).toBeGreaterThan(edit.start);
    });
  }
});
