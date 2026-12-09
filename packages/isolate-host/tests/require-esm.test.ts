/**
 * `require(esm)` and ES module files in the guest as Node 24's default (`--require-module`,
 * `process.features.require_module === true`), against live Node over the same files; ADR-0557's
 * 2026-11-24 `--no-require-module` line is withdrawn (§Corrections 2026-12-07). `<root>` = the
 * oracle's cwd (realpath) and the guest's `/workspace`. Each pinned row names its owner and is
 * built from Node's row, so a fix turns it red.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { closureFiles, inNode, inSandbox } from './package-closure.ts';
import { nodeRun } from './support.ts';

const FILES: Readonly<Record<string, string>> = {
  'm.mjs': 'export const a = 1;',
  'pk/package.json': '{}',
  'pk/m.mjs': 'export const a = 1;',
  'n.mjs': 'var x = 1;',
  'tm/package.json': '{"type":"module"}',
  'tm/x.js': 'export const a = 1;',
  'tm/v.js': 'var x = 1;',
  'tm/r.js': 'let require = 1;',
  'tm/m.mjs': 'export const a = 1;',
  'tm/bad.js': 'export const = ;',
  'node_modules/esmpkg/package.json': '{"type":"module","main":"i.js"}',
  'node_modules/esmpkg/i.js': 'export default 1;',
  's.js': 'export const a = 1;',
  'b.js': 'let require = 1;',
  'd.js': 'const exports = 1;',
  'a.cjs': 'let require = 1;',
  'e.cjs': 'export const a = 1;',
  'i.js': 'import x from "fs";',
  'im.js': 'console.log(import.meta.url);',
  'c.cjs': 'module.exports = { a: 2 };',
  'kid.js': 'module.exports = module;',
  'node_modules/dual/package.json':
    '{"name":"dual","exports":{".":{"module-sync":"./r.mjs","default":"./i.js"}}}',
  'node_modules/dual/r.mjs': 'export default "esm";',
  'node_modules/dual/i.js': 'module.exports = "cjs";',
};

const ROWS = [
  './m.mjs',
  './pk/m.mjs',
  './n.mjs',
  './tm/x.js',
  './tm/v.js',
  './tm/r.js',
  './tm/m.mjs',
  './tm/bad.js',
  'esmpkg',
  './s.js',
  './b.js',
  './d.js',
  './a.cjs',
  './e.cjs',
  './i.js',
  './im.js',
  'dual',
];
/** CommonJS files Node fails to compile (and warns "Failed to load the ES module" for). */
const CJS_SYNTAX_ROWS = ['./a.cjs', './e.cjs'];

/** Run by `require` from `-e` and from `probe.js`; its last stdout line is one JSON row per case. */
const PROBE = `
const path = require('path');
const show = (e) => e === null || typeof e !== 'object' ? ['thrown', String(e)] : [
  e.constructor === Error ? 'Error' : e.constructor.name, e.name, e.code ?? null, e.message,
  String(e.stack).split('\\n')[0], Object.getOwnPropertyNames(e), String(e).split('\\n')[0],
];
const rows = [['features', process.features.require_module]];
for (const f of ${JSON.stringify(ROWS)}) {
  try { rows.push([f, 'value', JSON.stringify(require(f))]); } catch (e) { rows.push([f, show(e)]); }
}
rows.push(['resolve', require.resolve('dual')]);
// The default .js hook called directly with a plain object for a module.
for (const f of ['./tm/v.js', './tm/x.js', './m.mjs']) {
  const abs = path.resolve(f);
  try { require.extensions['.js']({}, abs); rows.push(['hook', f, 'loaded']); }
  catch (e) { rows.push(['hook', f, show(e)]); }
}
// The same hook on a real module that has a parent (this one).
const kid = require('./kid.js');
for (const f of ['./tm/v.js', './tm/x.js', './m.mjs']) {
  const abs = path.resolve(f);
  try { require.extensions['.js'](kid, abs); rows.push(['hook-parent', f, 'loaded']); }
  catch (e) { rows.push(['hook-parent', f, show(e)]); }
}
console.log(JSON.stringify(rows).split(process.cwd()).join('<root>'));
`;

type Row = readonly unknown[];

const writeFiles = `const fs = require('fs'); for (const [p, c] of Object.entries(${JSON.stringify(FILES)})) { fs.mkdirSync(require('path').dirname(p), { recursive: true }); fs.writeFileSync(p, c); }`;

interface Run {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}

/** `node -e code` in a fresh dir, that dir printed as `<root>`. */
async function nodeEvalIn(code: string): Promise<Run> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-require-esm-')));
  try {
    const r = await nodeRun(['-e', code], { cwd: root, env: {} });
    const at = (text: string): string => text.split(root).join('<root>');
    return { stdout: at(r.stdout), stderr: at(r.stderr), exitCode: r.status };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** `node <entry>` over `files` (`inNode`), its dir printed as `/workspace` (the guest's). */
function nodeFile(files: Map<string, Uint8Array>, entry: string): Run {
  const r = inNode(files, entry, 'out/none');
  // `inNode`'s temp dir: the one absolute path in its output that is not the guest's.
  const at = (text: string): string =>
    text.replace(/\/tmp\/isolate-host-library-oracle-[^/\s'"]+/g, '/workspace');
  return { stdout: at(r.stdout), stderr: at(r.stderr), exitCode: r.exitCode };
}

const fileMap = (extra: Readonly<Record<string, string>> = {}): Map<string, Uint8Array> =>
  new Map(Object.entries({ ...FILES, ...extra }).map(([p, c]) => [p, new TextEncoder().encode(c)]));

const loaderError = (code: string, message: string): unknown[] => [
  'ModuleLoadError',
  'ModuleLoadError',
  code,
  message,
];

/**
 * A module that fails to compile is rifty's `ModuleLoadError` (`SYNTAX_ERROR`) around the
 * parser's message on every host, not V8's `SyntaxError`
 * (`backlog/runtime-js/module-compile-error-node-syntax-error`, user-deferred).
 */
function pinRow(row: Row): Row {
  const [f, e] = row as [string, unknown[]];
  if (CJS_SYNTAX_ROWS.includes(f)) {
    expect(e.slice(0, 3)).toEqual(['SyntaxError', 'SyntaxError', null]);
    return [
      f,
      loaderError('SYNTAX_ERROR', `Failed to compile CJS module <root>/${f.slice(2)}: ${e[3]}`),
    ];
  }
  if (f === './tm/bad.js') {
    expect(e.slice(0, 4)).toEqual(['SyntaxError', 'SyntaxError', null, "Unexpected token '='"]);
    return [
      f,
      loaderError(
        'SYNTAX_ERROR',
        'Failed to parse ESM source for <root>/tm/bad.js: Unexpected token (1:13)',
      ),
    ];
  }
  // The default `.js` hook given a plain object for an ES module file: Node calls its
  // `_compile` (TypeError), rifty loads the file (`backlog/runtime-js/esm-loader-node-divergences`).
  if (row[0] === 'hook') {
    expect(row[2]).toEqual([
      'TypeError',
      'TypeError',
      null,
      'module._compile is not a function',
      'TypeError: module._compile is not a function',
      ['stack', 'message'],
      'TypeError: module._compile is not a function',
    ]);
    return [row[0], row[1], 'loaded'];
  }
  return row;
}

/** Rows: Node's, pinned rows projected to the four fields rifty's error carries. */
function compare(nodeStdout: string, guestStdout: string): void {
  const last = (out: string): Row[] => JSON.parse(out.trimEnd().split('\n').at(-1) ?? '') as Row[];
  const pinned = new Set([...CJS_SYNTAX_ROWS, './tm/bad.js']);
  const project = (row: Row): Row =>
    pinned.has(row[0] as string) ? [row[0], (row[1] as unknown[]).slice(0, 4)] : row;
  expect(last(guestStdout).map(project)).toEqual(last(nodeStdout).map(pinRow));
  // Before the rows: what the required modules print (`im.js`: its `import.meta.url`).
  const head = (out: string): string[] => out.trimEnd().split('\n').slice(0, -1);
  expect(head(guestStdout)).toEqual(head(nodeStdout));
}

/** Node's "Failed to load the ES module" warning: absent in rifty (`backlog/runtime-js/cjs-esm-syntax-load-warning`). */
function expectNodeWarnings(stderr: string, root: string): void {
  for (const f of CJS_SYNTAX_ROWS) {
    expect(stderr).toContain(
      `Warning: Failed to load the ES module: ${root}/${f.slice(2)}. Make sure to set "type": "module" in the nearest package.json file or use the .mjs extension.`,
    );
  }
}

describe('isolate require as Node 24 (require(esm) on)', () => {
  it('from -e: features, require(esm) and syntax detection rows, module-sync, the .js hook', async () => {
    const code = `${writeFiles}\n${PROBE}`;
    const node = await nodeEvalIn(code);
    expect(node.exitCode, node.stderr).toBe(0);
    expectNodeWarnings(node.stderr, '<root>');
    const guest = await runCode(code);
    expect({ exitCode: guest.exitCode, stderr: guest.stderr }).toEqual({ exitCode: 0, stderr: '' });
    compare(node.stdout, guest.stdout.split('/workspace').join('<root>'));
  });

  it('from a file (node probe.js)', { timeout: 60_000 }, async () => {
    const files = fileMap({ 'probe.js': PROBE });
    const node = nodeFile(files, 'probe.js');
    expect(node.exitCode, node.stderr).toBe(0);
    expectNodeWarnings(node.stderr, '/workspace');
    const guest = await inSandbox(files, 'probe.js', 'out/none');
    expect({ exitCode: guest.exitCode, stderr: guest.stderr }).toEqual({ exitCode: 0, stderr: '' });
    compare(
      node.stdout.split('/workspace').join('<root>'),
      guest.stdout.split('/workspace').join('<root>'),
    );
  });
});

describe('ES module entries and import() run as in Node', () => {
  for (const entry of ['m.mjs', 'tm/x.js', 's.js', 'i.js', 'im.js']) {
    it(`node ${entry}`, { timeout: 60_000 }, async () => {
      const files = fileMap();
      const node = nodeFile(files, entry);
      expect(node.exitCode, node.stderr).toBe(0);
      const guest = await inSandbox(files, entry, 'out/none');
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual(
        node,
      );
    });
  }

  it(
    'import() from a file: ES modules, syntax-detected .js, CommonJS and builtins',
    { timeout: 60_000 },
    async () => {
      const files = fileMap({
        'imp.js': `const rows = [];
(async () => {
  for (const f of ['./s.js', './b.js', './m.mjs', './tm/x.js', './c.cjs', 'node:path']) {
    // A builtin's namespace keys: backlog runtime-js/builtin-esm-namespace-key-order.
    try { const m = await import(f); rows.push([f, 'ok', typeof m.default, f.startsWith('node:') ? '' : Object.keys(m).join()]); }
    catch (e) { rows.push([f, e.name, e.message.split(' (')[0]]); }
    try { require(f); rows.push([f, 'req ok']); } catch (e) { rows.push([f, 'req', e.code ?? null]); }
  }
  console.log(JSON.stringify(rows));
})();`,
      });
      const node = nodeFile(files, 'imp.js');
      expect(node.exitCode, node.stderr).toBe(0);
      expect(JSON.parse(node.stdout)).toContainEqual(['./tm/x.js', 'req ok']);
      const guest = await inSandbox(files, 'imp.js', 'out/none');
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual(
        node,
      );
    },
  );

  it(
    'import() by file: URL string and URL object (ADR-0590), CommonJS and ES module',
    { timeout: 60_000 },
    async () => {
      const files = fileMap({
        'imp-url.js': `const { pathToFileURL } = require('url');
const rows = [];
(async () => {
  for (const f of ['c.cjs', 'm.mjs']) {
    for (const spec of [pathToFileURL(require('path').resolve(f)).href, new URL(f, pathToFileURL(__filename))]) {
      try { const m = await import(spec); rows.push([f, typeof spec, 'ok', Object.keys(m).join()]); }
      catch (e) { rows.push([f, typeof spec, e.name, e.message.split(' (')[0]]); }
    }
  }
  console.log(JSON.stringify(rows));
})();`,
      });
      const node = nodeFile(files, 'imp-url.js');
      expect(JSON.parse(node.stdout)).toEqual([
        ['c.cjs', 'string', 'ok', 'default,module.exports'],
        ['c.cjs', 'object', 'ok', 'default,module.exports'],
        ['m.mjs', 'string', 'ok', 'a'],
        ['m.mjs', 'object', 'ok', 'a'],
      ]);
      const guest = await inSandbox(files, 'imp-url.js', 'out/none');
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual(
        node,
      );
    },
  );

  it('import() from -e stays the named gap (string-source ES modules: runtime-js/node-cli-esm-eval-context)', async () => {
    const guest = await runCode(`${writeFiles}\nimport('./m.mjs').then((m) => console.log(m.a));`);
    expect(guest.exitCode).toBe(1);
    expect(guest.stderr).toMatch(/Not implemented: isolate-host\.dynamic-import /);
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = (name: string): string => realpathSync(join(here, '../node_modules', name));

describe('module-sync dual packages load their CommonJS entry (user scenario)', () => {
  it(
    'is-generator-function 1.1.2 and is-async-function 2.1.1 give Node’s verdicts',
    { timeout: 120_000 },
    async () => {
      const files = new Map([
        ...closureFiles('is-generator-function', pkgRoot('is-generator-function')),
        ...closureFiles('is-async-function', pkgRoot('is-async-function')),
      ]).set('gen.cjs', readFileSync(join(here, 'fixtures/require-esm/gen.cjs')));
      const expected =
        'is-generator-function true false false false\nis-async-function false true false false\n';
      expect(inNode(files, 'gen.cjs', 'out/none')).toMatchObject({
        exitCode: 0,
        stdout: expected,
        stderr: '',
      });
      const guest = await inSandbox(files, 'gen.cjs', 'out/none');
      expect(guest).toEqual({ stdout: expected, stderr: '', exitCode: 0 });
    },
  );
});
