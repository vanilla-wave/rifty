// `node targets.mjs <head io/src/index.ts> <main io/src/index.ts> <esbuild 0.21.5 dir> <esbuild 0.28.0 dir>`:
// bundles each io at Vite 5.4.21's dev pre-bundle target (`ESBUILD_MODULES_TARGET`,
// vite/dist/node/constants.js; Vite 5.4.21 depends on esbuild ^0.21.3) and single targets; per row
// the build's errors by kind, else whether the bundle parses.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const [head, base, dir21, dir28] = process.argv.slice(2);
const E21 = require(dir21);
const E28 = require(dir28);
const targets = {
  'vite 5.4 default [es2020,edge88,firefox78,chrome87,safari14]': [
    'es2020',
    'edge88',
    'firefox78',
    'chrome87',
    'safari14',
  ],
  es2020: ['es2020'],
  es2021: ['es2021'],
  chrome87: ['chrome87'],
  chrome90: ['chrome90'],
  safari14: ['safari14'],
  safari16: ['safari16'],
  chrome108: ['chrome108'],
  es2022: ['es2022'],
};
function parse(code) {
  try {
    new Function(code.replace(/^export \{[^}]*\};?\s*$/m, ''));
    return 'parses';
  } catch (e) {
    return String(e);
  }
}
for (const [ev, esb] of [
  ['0.21.5', E21],
  ['0.28.0', E28],
]) {
  if (esb.version !== ev) throw new Error(esb.version);
  for (const [tree, entry] of [
    ['head', head],
    ['main', base],
  ]) {
    for (const [name, target] of Object.entries(targets)) {
      let row;
      try {
        const r = await esb.build({
          entryPoints: [entry],
          bundle: true,
          write: false,
          format: 'esm',
          platform: 'browser',
          target,
          logLevel: 'silent',
        });
        row = `build ok; ${parse(r.outputFiles[0].text)}`;
      } catch (e) {
        const kinds = {};
        for (const x of e.errors ?? []) {
          const k = x.text.replace(/"[^"]*"/g, '"…"').slice(0, 90);
          kinds[k] = (kinds[k] ?? 0) + 1;
        }
        row = `build fails: ${(e.errors ?? []).length} errors ${JSON.stringify(kinds)}`;
      }
      console.log(`esbuild ${ev} | ${tree} | ${name} | ${row}`);
    }
  }
}
