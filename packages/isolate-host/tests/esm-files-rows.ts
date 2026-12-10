/**
 * ES module files in the isolate guest against live `node <entry>` v24.16.0 over the same files
 * (ADR-0557): the one table of `esm-files.test.ts`. Node's side of
 * every row gave one answer in 20 plain runs and 20 beside a busy loop (2026-12-07; ADR-0594 rows
 * 2026-12-09).
 */

import { corpusFiles } from '../../../tools/node-parity-runner/cases/modules/esm-import-binding-corpus-files.ts';
import { CORPUS } from '../../../tools/node-parity-runner/cases/modules/esm-import-binding-corpus.ts';
import {
  TLA_DECLARATION_END_ENTRY,
  TLA_DECLARATION_END_FILES,
} from '../../../tools/node-parity-runner/cases/modules/esm-tla-declaration-end-programs.ts';
import {
  MODULE_REGISTER_FILES,
  URL_INSTANCE_FILES,
  WASM_IMPORT_FILES,
} from '../../../tools/node-parity-runner/cases/modules/loader-gap-programs.ts';

/** What a row compares (`project`). */
export type Compare =
  /** stdout, stderr and exit code, byte for byte. */
  | 'all'
  /**
   * An ending with Node's error report: stdout, exit code and the report's error line. The rest of
   * the report is rifty's on every host (no source header, a path for a file URL, shifted ESM
   * lines: compat modules.md "ESM stack positions", direction F).
   */
  | 'fatal';

export interface Projection {
  readonly stdout: string;
  readonly exitCode: number | null;
  readonly stderr?: string;
  /** `fatal`: the report's first `Name: message` line. */
  readonly errorLine?: string | null;
  readonly termination?: string;
  /** Files under `out/` after the run (`check: 'out'`), path → text. */
  readonly out?: Readonly<Record<string, string>>;
}

export interface EsmRow {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  readonly compare: Compare;
  /** Read back `out/` after the run (a pinned ending must not write what Node does not). */
  readonly out?: true;
  /** Guest `exec` deadline; rows that never end in the guest only. */
  readonly timeoutMs?: number;
  /** A declared divergence, its owner in the function's module: Node's stdout as the guest's must be. */
  readonly nodeDeclared?: (nodeStdout: string) => string;
  /**
   * A declared divergence: its owner (backlog item and compat row), Node's projection as live
   * Node gives it, and the guest's. A fix turns the row red until the pin goes.
   */
  readonly pin?: {
    readonly owner: string;
    readonly node: Projection;
    /** The guest's projection; several when the guest's own timing decides (owner says so). */
    readonly guest: Projection | readonly Projection[];
  };
}

// What an imported name means (scope, ASI, receiver): the whole generated corpus, both forms, in
// slices within a sandbox's defaults (all at once: 29 MB of modules, `termination: 'memory'` at
// 256 MiB) and printing under 1 MiB (`maxOutputBytes`, and spawnSync's buffer on Node's side).
const CORPUS_SLICES = 24;
const corpusRows: EsmRow[] = [];
for (let k = 0; k < CORPUS_SLICES; k++) {
  const per = Math.ceil(CORPUS.length / CORPUS_SLICES);
  const slice = corpusFiles(CORPUS.slice(k * per, (k + 1) * per));
  corpusRows.push(
    {
      name: `imported names: generated corpus ${k + 1}/${CORPUS_SLICES} from a .mjs entry and its import()s`,
      files: { ...slice.files, 'main.mjs': slice.mjsEntry },
      entry: 'main.mjs',
      compare: 'all',
      nodeDeclared: slice.nodeAsMain,
    },
    {
      name: `imported names: generated corpus ${k + 1}/${CORPUS_SLICES} by require(esm)`,
      files: { ...slice.files, 'main.cjs': slice.cjsEntry },
      entry: 'main.cjs',
      compare: 'all',
      nodeDeclared: slice.nodeAsMain,
    },
  );
}

const BEFORE_EXIT_OWNER =
  'backlog runtime-js/process-before-exit-event; compat process.md "`\'beforeExit\'` event"';
const DIVERGENCE_OWNER =
  'backlog runtime-js/esm-loader-node-divergences; compat modules.md "ES module resolution and shapes Node differs on"';

export const ESM_ROWS: readonly EsmRow[] = [
  {
    name: 'mjs entry: builtin and relative imports, import.meta',
    files: {
      'main.mjs': `import fs, { readFileSync } from 'node:fs';
import { a } from './m.mjs';
console.log(typeof fs.readFileSync, readFileSync === fs.readFileSync, a);
console.log(import.meta.url, import.meta.dirname, import.meta.filename);
console.log(import.meta.resolve('./m.mjs'), import.meta.resolve('pkg'), import.meta.resolve('node:fs'));
console.log('main' in import.meta, import.meta.main, Object.keys(import.meta).sort().join());
`,
      'm.mjs': 'export const a = 1;',
      'node_modules/pkg/package.json':
        '{"name":"pkg","exports":{"import":"./i.mjs","require":"./r.cjs"}}',
      'node_modules/pkg/i.mjs': 'export default "i";',
      'node_modules/pkg/r.cjs': 'module.exports = "r";',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: '"type": "module" package: a .js entry has no CommonJS wrapper',
    files: {
      'package.json': '{"type":"module"}',
      'main.js':
        'console.log(typeof require, typeof module, typeof exports, typeof __filename, typeof __dirname);',
    },
    entry: 'main.js',
    compare: 'all',
  },
  {
    name: 'typeless .js with ESM syntax (syntax detection)',
    files: { 'main.js': 'import p from "node:path"; console.log(p.sep, typeof require);' },
    entry: 'main.js',
    compare: 'all',
  },
  {
    name: '.cjs inside a module package requires its ES module .js',
    files: {
      'package.json': '{"type":"module"}',
      'main.cjs':
        'const m = require("./m.js"); console.log(m.a, Object.keys(m), require("./package.json").type);',
      'm.js': 'export const a = 2;',
    },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'import of CommonJS: default, named exports by the lexer, namespace keys',
    files: {
      'main.mjs': `import def, { a, b, d } from './c.cjs';
import * as ns from './c.cjs';
import * as rns from './re.cjs';
import * as es from './es.cjs';
import esd from './es.cjs';
import * as me from './me.cjs';
import * as tr from './t.cjs';
const keys = (o) => Object.keys(o).sort().join();
console.log(JSON.stringify(def), a, b, d, keys(ns));
console.log(keys(rns), keys(es), esd, keys(me), keys(tr), tr.bar, tr.baz);
`,
      'c.cjs': `exports.a = 1; module.exports.b = 2; Object.defineProperty(exports, 'c', { enumerable: true, get() { return 3; } }); exports['d'] = 4;`,
      're.cjs': `module.exports = { ...require('./c.cjs'), z: 1 };`,
      'es.cjs': `Object.defineProperty(exports, '__esModule', { value: true }); exports.default = 'dflt'; exports.x = 1;`,
      'me.cjs': 'const p = 1, q = 2; module.exports = { p, q };',
      't.cjs': `"use strict"; Object.defineProperty(exports, "__esModule", { value: true }); exports.foo = void 0; var x_1 = require("./x.cjs"); Object.defineProperty(exports, "bar", { enumerable: true, get: function () { return x_1.bar; } }); __exportStar(require("./x.cjs"), exports); function __exportStar(m, e) { for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(e, p)) e[p] = m[p]; } exports.foo = 1;`,
      'x.cjs': 'exports.bar = 2; exports.baz = 3;',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'the namespace of a CommonJS module lists its keys in code-unit order',
    files: {
      'main.mjs': `import * as ns from './c.cjs'; console.log(Object.keys(ns).join());`,
      'c.cjs': 'exports.b = 1; exports.a = 2; exports.__esModule = true;',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: { stdout: '__esModule,a,b,default,module.exports\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'default,module.exports,b,a,__esModule\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a named import the CommonJS lexer does not see (a getter) fails at link',
    files: {
      'main.mjs': `console.log('never'); import { c } from './c.cjs';`,
      'c.cjs': `Object.defineProperty(exports, 'c', { enumerable: true, get() { return 3; } });`,
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "SyntaxError: Named export 'c' not found. The requested module './c.cjs' is a CommonJS module, which may not support all module.exports as named exports.",
      },
      guest: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "SyntaxError: The requested module '/workspace/c.cjs' does not provide an export named 'c' (imported by /workspace/main.mjs)",
      },
    },
  },
  {
    name: 'import() from an ES module and from CommonJS; JSON with { type: "json" }',
    files: {
      'main.mjs': `const a = await import('./c.cjs');
const b = await import('./m.mjs');
const f = await import('node:fs');
const j = await import('./x.json', { with: { type: 'json' } });
console.log(Object.keys(a).join(), Object.keys(b).join(), typeof f.default.readFileSync, j.default.k);
await (await import('./from.cjs')).default;
`,
      'c.cjs': 'exports.q = 1;',
      'm.mjs': 'export const w = 1; export default 2;',
      'x.json': '{"k":7}',
      'from.cjs': `module.exports = import('./m.mjs').then((m) => console.log('from cjs', m.w, m.default));`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'static JSON import with { type: "json" }',
    files: {
      'main.mjs': `import d from './d.json' with { type: 'json' }; console.log(d.k);`,
      'd.json': '{"k":1}',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'JSON import without the type attribute',
    files: {
      'main.mjs': `try { const d = await import('./d.json'); console.log('loaded', d.default.k) } catch (e) { console.log(e.code) }`,
      'd.json': '{"k":1}',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: 'backlog runtime-js/import-attributes; compat modules.md "Import attributes"',
      node: { stdout: 'ERR_IMPORT_ATTRIBUTE_MISSING\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'loaded 1\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'top-level await: a timer, then a module whose own body awaits',
    files: {
      'main.mjs': `console.log('a'); await new Promise((r) => setTimeout(r, 5)); console.log('b'); const { v } = await import('./t.mjs'); console.log(v);`,
      't.mjs': 'export const v = await Promise.resolve(3);',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'evaluation order across top-level-await siblings',
    files: {
      'main.mjs': `import './a.mjs'; import './b.mjs'; import './c.mjs'; console.log('main');`,
      'a.mjs': `console.log('a start'); await new Promise((r) => setTimeout(r, 10)); console.log('a end');`,
      'b.mjs': `console.log('b');`,
      'c.mjs': `import './d.mjs'; console.log('c');`,
      'd.mjs': `console.log('d start'); await null; console.log('d end');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'live bindings, function hoisting across a cycle, export * and its ambiguity',
    files: {
      'main.mjs': `import { count, inc } from './a.mjs';
import { f } from './h1.mjs';
import * as ns from './r.mjs';
console.log(count); inc(); console.log(count, f());
console.log(Object.keys(ns).join(), ns[Symbol.toStringTag]);
`,
      'a.mjs': 'export let count = 0; export function inc() { count++; }',
      'h1.mjs': `import { g } from './h2.mjs'; export function f() { return g(); }`,
      'h2.mjs': `import { f } from './h1.mjs'; export function g() { return 'g' + typeof f; }`,
      'r.mjs': `export * from './x.mjs'; export * from './y.mjs'; export { default as d } from './x.mjs';`,
      'x.mjs': 'export const x = 1, dup = 1; export default "X";',
      'y.mjs': 'export const y = 2, dup = 2;',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a cycle reads a binding before its initialization',
    files: {
      'main.mjs': `import './p.mjs';`,
      'p.mjs': `import { q } from './q.mjs'; export const p = 1;`,
      'q.mjs': `import { p } from './p.mjs'; console.log('q runs'); console.log(p); export const q = 1;`,
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner:
        'backlog runtime-js/esm-module-job-graph-parity; compat modules.md "ESM cycles (mutating exports visible)"',
      node: {
        stdout: 'q runs\n',
        exitCode: 1,
        errorLine: "ReferenceError: Cannot access 'p' before initialization",
      },
      guest: {
        stdout: 'q runs\n',
        exitCode: 1,
        errorLine: "ReferenceError: Cannot access 'p' before initialization",
      },
    },
  },
  {
    name: 'require(esm): namespace, default, features, a "type": "module" .js',
    files: {
      'main.cjs': `const m = require('./m.mjs'); console.log(m.a, m.default, m.__esModule, Object.keys(m).join(), process.features.require_module, require('./tm/x.js').b);`,
      'm.mjs': 'export const a = 1; export default 2;',
      'tm/package.json': '{"type":"module"}',
      'tm/x.js': 'export const b = 3;',
    },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'require(esm) printed with console.log',
    files: { 'main.cjs': `console.log(require('./m.mjs'));`, 'm.mjs': 'export default 1;' },
    entry: 'main.cjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: '[Module: null prototype] { __esModule: true, default: 1 }\n',
        stderr: '',
        exitCode: 0,
      },
      guest: { stdout: '{ __esModule: true, default: [Getter] }\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'require(esm) of a graph with top-level await: ERR_REQUIRE_ASYNC_MODULE',
    files: {
      // The error's class: rifty's ModuleLoadError, `name` 'Error' (compat modules.md "Caught loader errors").
      'main.cjs': `try { require('./t.mjs') } catch (e) { console.log(e.code, e.name, e instanceof Error) }`,
      't.mjs': 'await 1; export const a = 1;',
    },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'require(esm) with top-level await, uncaught',
    files: { 'main.cjs': `require('./t.mjs')`, 't.mjs': 'await 1; export const a = 1;' },
    entry: 'main.cjs',
    compare: 'fatal',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: '',
        exitCode: 1,
        errorLine:
          'Error [ERR_REQUIRE_ASYNC_MODULE]: require() cannot be used on an ESM graph with top-level await. Use import() instead. To see where the top-level await comes from, use --experimental-print-required-tla.',
      },
      guest: {
        stdout: '',
        exitCode: 1,
        errorLine:
          'Error [ERR_REQUIRE_ASYNC_MODULE]: require() cannot be used on an ESM graph with top-level await: /workspace/t.mjs',
      },
    },
  },
  {
    name: 'require(esm): cache identity with import(), one evaluation, a cycle through require',
    files: {
      'main.cjs': `const r = require('./m.mjs');
try { console.log(require('./a.mjs').a) } catch (e) { console.log(e.code) }
import('./m.mjs').then((i) => console.log(i === r, i.default === r.default, globalThis.runs));`,
      'm.mjs': 'globalThis.runs = (globalThis.runs || 0) + 1; export default {};',
      'a.mjs': `import { createRequire } from 'node:module'; const r = createRequire(import.meta.url); export const a = 1; console.log(typeof r('./b.cjs'));`,
      'b.cjs': `try { require('./a.mjs') } catch (e) { console.log('b', e.code) } module.exports = 1;`,
    },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'require(esm) of a module exporting "module.exports"',
    files: {
      'main.cjs': `const f = require('./m.mjs'); console.log(typeof f, f(), f.x);`,
      'm.mjs': `const f = () => 1; export { f as 'module.exports' }; export const x = 1;`,
    },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'createRequire(import.meta.url)',
    files: {
      'main.mjs': `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); console.log(require('./d.json').k, require.resolve('./d.json'));`,
      'd.json': '{"k":1}',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'package exports conditions: node, import, require, module-sync, default',
    files: {
      'main.mjs': `import a from 'pkg'; import b from 'pkg/sub'; import { createRequire } from 'node:module';
const r = createRequire(import.meta.url);
console.log(a, b, r('pkg'), r('pkg/sub').default, import.meta.resolve('pkg'));`,
      'node_modules/pkg/package.json': JSON.stringify({
        name: 'pkg',
        exports: {
          '.': { node: { import: './ni.mjs', require: './nr.cjs' }, default: './d.js' },
          './sub': { 'module-sync': './ms.mjs', default: './sd.cjs' },
        },
      }),
      'node_modules/pkg/ni.mjs': 'export default "node-import";',
      'node_modules/pkg/nr.cjs': 'module.exports = "node-require";',
      'node_modules/pkg/d.js': 'module.exports = "d";',
      'node_modules/pkg/ms.mjs': 'export default "module-sync";',
      'node_modules/pkg/sd.cjs': 'module.exports = "sd";',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'package imports field with conditions',
    files: {
      'package.json': JSON.stringify({
        name: 'app',
        type: 'module',
        imports: { '#x': { import: './xi.js', default: './xd.cjs' } },
      }),
      'main.js': `import x from '#x'; console.log(x);`,
      'xi.js': 'export default "xi";',
      'xd.cjs': 'module.exports = "xd";',
    },
    entry: 'main.js',
    compare: 'all',
  },
  {
    name: 'dual package: import and require get their own instances',
    files: {
      'main.mjs': `import i from 'dual'; import { createRequire } from 'node:module'; const r = createRequire(import.meta.url)('dual'); console.log(i.k, r.k, i === r);`,
      'node_modules/dual/package.json': JSON.stringify({
        name: 'dual',
        exports: { import: './i.mjs', require: './r.cjs' },
      }),
      'node_modules/dual/i.mjs': 'export default { k: "esm" };',
      'node_modules/dual/r.cjs': 'module.exports = { k: "cjs" };',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'node: builtins by import',
    files: {
      'main.mjs': `import { EventEmitter } from 'node:events'; import ee from 'events'; import * as p from 'node:path'; import { promises } from 'fs'; import process2 from 'node:process'; import { Buffer as B } from 'node:buffer';
console.log(ee === EventEmitter, typeof p.join, typeof promises.readFile, process2 === process, B === Buffer);`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an imported binding starting a line after one without a semicolon (ASI)',
    files: {
      'main.mjs': `import { box } from './lib.mjs'
let a
a = String(1)
box.add(1)
console.log(a, box.n)
`,
      'lib.mjs': 'export const box = { n: 0, add(k) { this.n += k } };',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  ...corpusRows,
  {
    name: 'a top-level await ending where an export declaration ends (generated forms)',
    files: { ...TLA_DECLARATION_END_FILES, 'main.mjs': TLA_DECLARATION_END_ENTRY },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a write to an import at the top level: Node ends the run with TypeError',
    files: {
      'main.mjs': `import { x } from './x.mjs';\nconsole.log('before');\nx = 5;\nconsole.log('after', x);\n`,
      'x.mjs': 'export const x = 1;',
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner:
        'backlog runtime-js/esm-import-binding-write-no-throw; compat modules.md "ESM import binding writes"',
      node: {
        stdout: 'before\n',
        exitCode: 1,
        errorLine: 'TypeError: Assignment to constant variable.',
      },
      guest: { stdout: 'before\nafter 1\n', exitCode: 0, errorLine: null },
    },
  },
  {
    name: 'missing module at link: ERR_MODULE_NOT_FOUND ends the run',
    files: { 'main.mjs': `console.log('never'); import './nope.mjs';` },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner:
        'backlog runtime-js/esm-import-miss-err-module-not-found; compat modules.md "Caught loader errors"',
      node: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/workspace/nope.mjs' imported from /workspace/main.mjs",
      },
      guest: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "ModuleLoadError: Cannot find module './nope.mjs' (imported from '/workspace/main.mjs') {",
      },
    },
  },
  {
    name: 'missing module and package by import(), caught',
    files: {
      'main.mjs': `for (const s of ['./nope.mjs', 'nopkg']) { try { await import(s) } catch (e) { console.log(e.code, e.message) } }`,
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner:
        'backlog runtime-js/esm-import-miss-err-module-not-found; compat modules.md "Caught loader errors"',
      node: {
        stdout:
          "ERR_MODULE_NOT_FOUND Cannot find module '/workspace/nope.mjs' imported from /workspace/main.mjs\nERR_MODULE_NOT_FOUND Cannot find package 'nopkg' imported from /workspace/main.mjs\n",
        stderr: '',
        exitCode: 0,
      },
      guest: {
        stdout:
          "MODULE_NOT_FOUND Cannot find module './nope.mjs' (imported from '/workspace/main.mjs')\nMODULE_NOT_FOUND Cannot find module 'nopkg' (imported from '/workspace/main.mjs')\n",
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'import of a directory and of a path without its extension',
    files: {
      'main.mjs': `for (const s of ['./dir', './m']) { try { await import(s); console.log(s, 'loaded') } catch (e) { console.log(s, e.code) } }`,
      'dir/index.js': '',
      'm.mjs': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: './dir ERR_UNSUPPORTED_DIR_IMPORT\n./m ERR_MODULE_NOT_FOUND\n',
        stderr: '',
        exitCode: 0,
      },
      guest: { stdout: './dir loaded\n./m loaded\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a subpath the package does not export',
    files: {
      'main.mjs': `try { await import('pkg/x') } catch (e) { console.log(e.code, e.message) }`,
      'node_modules/pkg/package.json': '{"name":"pkg","exports":{".":"./i.js"}}',
      'node_modules/pkg/i.js': '',
      'node_modules/pkg/x.js': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout:
          'ERR_PACKAGE_PATH_NOT_EXPORTED Package subpath \'./x\' is not defined by "exports" in /workspace/node_modules/pkg/package.json imported from /workspace/main.mjs\n',
        stderr: '',
        exitCode: 0,
      },
      guest: {
        stdout:
          "ERR_PACKAGE_PATH_NOT_EXPORTED Package subpath './x' is not defined by 'exports' in /workspace/node_modules/pkg/package.json\n",
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'a package imports itself by name',
    files: {
      'package.json': JSON.stringify({ name: 'app', type: 'module', exports: { '.': './lib.js' } }),
      'main.js': `try { console.log((await import('app')).default) } catch (e) { console.log(e.code) }`,
      'lib.js': 'export default "self";',
    },
    entry: 'main.js',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: { stdout: 'self\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'MODULE_NOT_FOUND\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a query or hash in a specifier: one instance per URL',
    files: {
      'main.mjs': `try { const a = await import('./m.mjs'); const b = await import('./m.mjs?x=1'); const c = await import('./m.mjs#h'); console.log(a === b, a === c, globalThis.n) } catch (e) { console.log(e.code) }`,
      'm.mjs': 'globalThis.n = (globalThis.n || 0) + 1;',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: { stdout: 'false false 3\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'MODULE_NOT_FOUND\n', stderr: '', exitCode: 0 },
    },
  },
  // `#` and `?` in a path are file name characters (a gap in the resolver once threw here).
  {
    name: 'an ES module entry whose path holds # (directory and file)',
    files: {
      'c#d/a#b.mjs': 'console.log(import.meta.url, import.meta.filename, import.meta.dirname);',
    },
    entry: 'c#d/a#b.mjs',
    compare: 'all',
  },
  {
    name: 'CommonJS entries whose path holds # or ?',
    files: {
      'a#b.js': `console.log('ok', __filename); require('./q?.js');`,
      'q?.js': `console.log('ok', __filename, __dirname); import('./a#b.js').then(() => console.log('import'), (e) => console.log(e.code));`,
    },
    entry: 'a#b.js',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: 'ok /workspace/a#b.js\nok /workspace/q?.js /workspace\nERR_MODULE_NOT_FOUND\n',
        stderr: '',
        exitCode: 0,
      },
      // `import('./a#b.js')` from CommonJS loads the file `a#b.js` (Node: `#b.js` is a hash).
      guest: {
        stdout: 'ok /workspace/a#b.js\nok /workspace/q?.js /workspace\nimport\n',
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'import.meta.resolve with a query or hash',
    files: {
      'main.mjs': `try { console.log(import.meta.resolve('./m.mjs?x'), import.meta.resolve('./m.mjs#h')) } catch (e) { console.log(e.code) }`,
      'm.mjs': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: 'file:///workspace/m.mjs?x file:///workspace/m.mjs#h\n',
        stderr: '',
        exitCode: 0,
      },
      guest: { stdout: 'MODULE_NOT_FOUND\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a CommonJS module imported by two file: URLs with queries: one evaluation, as Node',
    files: {
      'main.mjs': `import { pathToFileURL } from 'node:url'; const u = pathToFileURL('./m.cjs').href; const a = await import(u + '?t=1'); const b = await import(u + '?t=2'); console.log(a.default === b.default, globalThis.n);`,
      'm.cjs': 'globalThis.n = (globalThis.n || 0) + 1; module.exports = {};',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a JSON module namespace',
    files: {
      'main.mjs': `import * as j from './x.json' with { type: 'json' }; console.log(Object.keys(j).join(), j.default.k);`,
      'x.json': '{"k":1}',
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: { stdout: 'default 1\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'default,k 1\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a query in a file: URL import: one instance per URL (silent: one shared instance)',
    files: URL_INSTANCE_FILES,
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: { stdout: 'false 2\n', stderr: '', exitCode: 0 },
      // Silent: the URL's query is dropped, one instance (backlog esm-loader-node-divergences).
      guest: { stdout: 'true 1\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a syntax error in a dependency ends the run before any module runs',
    files: {
      'main.mjs': `console.log('never'); import './bad.mjs';`,
      'bad.mjs': 'export const = ;',
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner:
        'backlog runtime-js/module-compile-error-node-syntax-error; compat process.md "Fatal error stderr bytes"',
      node: { stdout: '', exitCode: 1, errorLine: "SyntaxError: Unexpected token '='" },
      guest: {
        stdout: '',
        exitCode: 1,
        errorLine:
          'ModuleLoadError: Failed to parse ESM source for /workspace/bad.mjs: Unexpected token (1:13) {',
      },
    },
  },
  {
    name: 'a missing named export ends the run before any module runs',
    files: {
      'main.mjs': `console.log('never'); import { nope } from './m.mjs';`,
      'm.mjs': 'export const a = 1;',
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner: DIVERGENCE_OWNER,
      node: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "SyntaxError: The requested module './m.mjs' does not provide an export named 'nope'",
      },
      guest: {
        stdout: '',
        exitCode: 1,
        errorLine:
          "SyntaxError: The requested module '/workspace/m.mjs' does not provide an export named 'nope' (imported by /workspace/main.mjs)",
      },
    },
  },
  {
    name: 'a throw at the top level',
    files: { 'main.mjs': `console.log('x');\nthrow new Error('boom');` },
    entry: 'main.mjs',
    compare: 'fatal',
  },
  {
    name: 'a rejected top-level await',
    files: { 'main.mjs': `console.log('x'); await Promise.reject(new Error('boom'));` },
    entry: 'main.mjs',
    compare: 'fatal',
  },
  {
    name: 'a rejected import caught by try/catch',
    files: {
      'main.mjs': `try { await import('./t.mjs'); } catch (e) { console.log('caught', e.message) } console.log('end');`,
      't.mjs': `throw new Error('inner');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'Promise.all / allSettled over dynamic imports, one failing, handled',
    files: {
      'main.mjs': `const r = await Promise.allSettled([import('./a.mjs'), import('./t.mjs'), import('./nope.mjs')]);
console.log(r.map((x) => x.status).join());
try { await Promise.all([import('./a.mjs'), import('./t.mjs')]) } catch (e) { console.log('all', e.message) }
console.log('end');`,
      'a.mjs': 'export default 1;',
      't.mjs': `await null; throw new Error('inner');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a rejection handled after two awaits in the same task',
    files: {
      'main.mjs': `const p = Promise.reject(new Error('x')); await null; await null; p.catch((e) => console.log('caught', e.message));`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an import rejected while the module waits on a timer (Node: fatal before the timer)',
    files: {
      'main.mjs': `const p = import('./t.mjs'); await new Promise((r) => setTimeout(r, 1)); try { await p } catch (e) { console.log('late', e.message) }`,
      't.mjs': `throw new Error('inner');`,
    },
    entry: 'main.mjs',
    compare: 'fatal',
    pin: {
      owner:
        'backlog runtime-js/node-eval-unhandled-rejection-timing; compat isolate-host.md "Unhandled rejection with other timers pending"',
      node: { stdout: '', exitCode: 1, errorLine: 'Error: inner' },
      // A `.catch` from a later task may still run before the exit (the owner's row).
      guest: [
        { stdout: 'late inner\n', exitCode: 1, errorLine: 'Error: inner' },
        { stdout: '', exitCode: 1, errorLine: 'Error: inner' },
      ],
    },
  },
  {
    name: 'an unhandled rejection after an awaited import',
    files: {
      'main.mjs': `await import('./a.mjs'); Promise.reject(new Error('u')); console.log('after');`,
      'a.mjs': '',
    },
    entry: 'main.mjs',
    compare: 'fatal',
  },
  {
    name: 'process.exit() while a dependency evaluates',
    files: {
      'main.mjs': `import './a.mjs'; console.log('not');`,
      'a.mjs': `console.log('a'); process.exit(3);`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'process.exitCode across top-level awaits',
    files: {
      'main.mjs': `console.log('a'); await null; process.exitCode = 4; await new Promise((r) => setTimeout(r, 1)); console.log('b');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'process.exit() from a timer while the entry awaits: nothing after it runs',
    files: {
      'main.mjs': `import fs from 'node:fs'; setTimeout(() => { console.log('bye'); process.exit(5); }, 0); await new Promise((r) => setTimeout(r, 50)); fs.writeFileSync('out/after.txt', 'x');`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'process.exit() from a timer while the entry awaits forever',
    files: {
      'main.mjs': `setTimeout(() => { console.log('bye'); process.exit(5); }, 10); await new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an uncaught error in a timer while the entry awaits: nothing after it runs',
    files: {
      'main.mjs': `import fs from 'node:fs'; setTimeout(() => { throw new Error('in timer'); }, 0); await new Promise((r) => setTimeout(r, 50)); fs.writeFileSync('out/after.txt', 'x');`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'fatal',
    out: true,
  },
  {
    name: "an exported then: a static import never calls it, the entry's runs once (Node imports it)",
    files: {
      'main.mjs': `import { x } from './dep.mjs'; import { y } from './tla.mjs'; console.log(x, y); export function then() { console.log('main then'); }`,
      'dep.mjs': `export const x = 1; export function then() { console.log('dep then'); }`,
      'tla.mjs': `await null; export const y = 2; export function then() { console.log('tla then'); }`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an exported then: import() calls it once, as a thenable',
    files: {
      'main.mjs': `const v = await import('./dep.mjs'); console.log(v);`,
      'dep.mjs': `export function then(resolve) { console.log('then'); resolve(42); }`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: "a throw in the entry's exported then is fatal",
    files: { 'main.mjs': `console.log('ran'); export function then() { throw new Error('t'); }` },
    entry: 'main.mjs',
    compare: 'fatal',
  },
  {
    name: 'a CommonJS entry whose exports have then',
    files: { 'main.cjs': `console.log('ran'); exports.then = () => console.log('then');` },
    entry: 'main.cjs',
    compare: 'all',
  },
  {
    name: 'goal scenario shape: new URL(..., import.meta.url), fileURLToPath, a CommonJS import, a written file',
    files: {
      'main.mjs': `import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import cj from './c.cjs';
const out = new URL('./out/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(new URL('r.txt', out), cj + ' ' + fileURLToPath(out));
console.log(fs.readFileSync(fileURLToPath(new URL('r.txt', out)), 'utf8'), pathToFileURL('/a b').href);`,
      'c.cjs': 'module.exports = "cjs";',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'module code is strict, top-level this is undefined',
    files: {
      'main.mjs': `console.log(this === undefined, typeof arguments); try { undeclared = 1; console.log('sloppy') } catch (e) { console.log(e.name) }`,
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner:
        'backlog runtime-js/esm-module-code-sloppy-mode; compat modules.md "ESM module code strict mode"',
      node: { stdout: 'true undefined\nReferenceError\n', stderr: '', exitCode: 0 },
      guest: { stdout: 'false object\nsloppy\n', stderr: '', exitCode: 0 },
    },
  },
  {
    name: 'a stack trace through ES module frames',
    files: {
      'main.mjs': `function f() { return new Error('e').stack.split('\\n').slice(0, 3).join('|'); }\nconsole.log(f());`,
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: 'backlog runtime-js/esm-stack-positions; compat modules.md "ESM stack positions"',
      node: {
        stdout:
          'Error: e|    at f (file:///workspace/main.mjs:1:23)|    at file:///workspace/main.mjs:2:13\n',
        stderr: '',
        exitCode: 0,
      },
      guest: {
        stdout:
          'Error: e|    at f (/workspace/main.mjs:6:23)|    at eval (/workspace/main.mjs:7:13)\n',
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'data: URL import',
    files: {
      'main.mjs': `try { const m = await import('data:text/javascript,export default 42'); console.log(m.default) } catch (e) { console.log(e.name, e.code, e.message) }`,
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner:
        'backlog runtime-js/process-module-loader-surface; compat modules.md "`data:` URL imports"',
      node: { stdout: '42\n', stderr: '', exitCode: 0 },
      guest: {
        stdout:
          "ModuleLoadError UNSUPPORTED_PROTOCOL Protocol in 'data:text/javascript,export default 42' is not supported in M2.\n",
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'import of a .wasm file (Node 24.16.0: a WebAssembly module, ExperimentalWarning)',
    files: WASM_IMPORT_FILES,
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: 'compat modules.md "WebAssembly module imports" (module-loader.wasm-import)',
      node: {
        stdout: '\n',
        stderr:
          '(node:<pid>) ExperimentalWarning: Importing WebAssembly module instances is an experimental feature and might change at any time\n(Use `node --trace-warnings ...` to show where the warning was created)\n',
        exitCode: 0,
      },
      guest: {
        stdout: 'NotImplementedError Not implemented: module-loader.wasm-import\n',
        stderr: '',
        exitCode: 0,
      },
    },
  },
  {
    name: 'module.register (Node loader hooks)',
    files: MODULE_REGISTER_FILES,
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: 'compat modules.md "`node:module` helpers" (module.register)',
      node: { stdout: 'registered\n', stderr: '', exitCode: 0 },
      guest: {
        stdout: 'NotImplementedError Not implemented: module.register\n',
        stderr: '',
        exitCode: 0,
      },
    },
  },
  // ADR-0594: an evaluation pending only on itself ends as Node: warning + 13 (rows below).
  {
    name: 'an entry top-level await that never settles',
    files: {
      'main.mjs': `import fs from 'node:fs'; console.log('a'); await new Promise(() => {}); fs.writeFileSync('out/after.txt', 'x');`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'a dependency top-level await that never settles',
    files: {
      'main.mjs': `import fs from 'node:fs'; import './d.mjs'; fs.writeFileSync('out/after.txt', 'x');`,
      'd.mjs': `console.log('d'); await new Promise(() => {});`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'two dependencies whose top-level awaits never settle',
    files: {
      'main.mjs': `import './a.mjs'; import './b.mjs'; console.log('main');`,
      'a.mjs': 'await new Promise(() => {});',
      'b.mjs': `console.log('b');\nawait new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an entry top-level await on an unref()ed timer',
    files: {
      'main.mjs': `import fs from 'node:fs'; console.log('a'); await new Promise((r) => setTimeout(r, 200).unref()); fs.writeFileSync('out/after.txt', 'x'); console.log('b');`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'a top-level await on AbortSignal.timeout',
    files: {
      'main.mjs': `await new Promise((r) => { AbortSignal.timeout(200).onabort = r; }); console.log('after');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a top-level await on timers/promises with ref: false',
    files: {
      'main.mjs': `import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep(200, 0, { ref: false });\nconsole.log('after');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a top-level events.once on an unref()ed setInterval',
    files: {
      'main.mjs': `import { EventEmitter, once } from 'node:events';\nconst e = new EventEmitter();\nsetInterval(() => e.emit('t'), 200).unref();\nawait once(e, 't');\nconsole.log('after');`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an unsettled top-level await after one that settled',
    files: { 'main.mjs': `await 1;\nconsole.log('a');\n  await new Promise(() => {});` },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an entry awaiting import() of a module that never settles',
    files: {
      'main.mjs': `console.log('a');\nawait import('./d.mjs');\nconsole.log('b');`,
      'd.mjs': 'await new Promise(() => {});',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an unsettled top-level await with process.exitCode set first: that code, no warning',
    files: { 'main.mjs': `process.exitCode = 3; console.log('a'); await new Promise(() => {});` },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'an unsettled top-level await with process.exitCode = 0: warning and 13',
    files: { 'main.mjs': 'process.exitCode = 0; await new Promise(() => {});' },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: "an unsettled top-level await: an 'exit' listener sees 13",
    files: {
      'main.mjs': `process.on('exit', (c) => console.log('exit', c, process.exitCode)); await new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: "an unsettled top-level await: an 'exit' listener's exitCode is the status",
    files: {
      'main.mjs': `process.on('exit', () => { process.exitCode = 5; }); await new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: "an unsettled top-level await: process.exit() in an 'exit' listener",
    files: {
      'main.mjs': `process.on('exit', (c) => { console.log('exit', c); process.exit(7); }); await new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a CommonJS entry whose import() never settles',
    files: {
      'main.js': `import('./d.mjs').then(() => require('fs').writeFileSync('out/after.txt', 'x')); console.log('sync end');`,
      'd.mjs': 'await new Promise(() => {});',
      'out/.keep': '',
    },
    entry: 'main.js',
    compare: 'all',
    out: true,
  },
  // Must not break: a top-level await on real pending work ends as before.
  {
    name: 'a top-level await on a timer',
    files: { 'main.mjs': `await new Promise((r) => setTimeout(r, 20)); console.log('after');` },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a top-level await on fs promises',
    files: {
      'main.mjs': `import fs from 'node:fs/promises'; await fs.writeFile('out/x.txt', 'x'); console.log(await fs.readFile('out/x.txt', 'utf8'));`,
      'out/.keep': '',
    },
    entry: 'main.mjs',
    compare: 'all',
    out: true,
  },
  {
    name: 'a top-level await on zlib one-shot calls and a gzip stream',
    files: {
      'main.mjs': `import zlib from 'node:zlib'; import { promisify } from 'node:util'; import { pipeline } from 'node:stream/promises'; import { Readable, Writable } from 'node:stream';
const packed = await promisify(zlib.gzip)('hello');
console.log(String(await promisify(zlib.gunzip)(packed)));
const parts = [];
await pipeline(Readable.from(['a', 'b']), zlib.createGzip(), new Writable({ write(c, e, cb) { parts.push(c); cb(); } }));
console.log(zlib.gunzipSync(Buffer.concat(parts)).toString());`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'import() inside an import() evaluation, both awaiting',
    files: {
      'main.mjs': `const m = await import('./a.mjs'); console.log(m.v);`,
      'a.mjs': `export const v = (await import('./b.mjs')).w;`,
      'b.mjs': 'await new Promise((r) => setTimeout(r, 10)); export const w = 1;',
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: 'a top-level await that rejects',
    files: { 'main.mjs': `console.log('a'); await Promise.reject(new Error('boom'));` },
    entry: 'main.mjs',
    compare: 'fatal',
  },
  {
    name: 'process.exit() while a top-level await never settles',
    files: {
      'main.mjs': `process.on('exit', (c) => console.log('exit', c)); setTimeout(() => process.exit(4), 10); await new Promise(() => {});`,
    },
    entry: 'main.mjs',
    compare: 'all',
  },
  {
    name: "a top-level await a 'beforeExit' listener settles",
    files: {
      'main.mjs': `let r; process.on('beforeExit', () => { console.log('be'); r(); }); await new Promise((x) => { r = x; }); console.log('after');`,
    },
    entry: 'main.mjs',
    compare: 'all',
    pin: {
      owner: BEFORE_EXIT_OWNER,
      node: { stdout: 'be\nafter\n', stderr: '', exitCode: 0 },
      guest: {
        stdout: '',
        stderr:
          "Warning: Detected unsettled top-level await at file:///workspace/main.mjs:1\nlet r; process.on('beforeExit', () => { console.log('be'); r(); }); await new Promise((x) => { r = x; }); console.log('after');\n                                                                    ^\n\n\n\n",
        exitCode: 13,
      },
    },
  },
];
