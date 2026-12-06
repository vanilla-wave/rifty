// What `memoryLimitMb` is charged for: a bundle, the same bundle with a comment of N bytes after its
// first line, its top-level names captured by an inner function, V8's heap after the compile.
//   node --no-node-snapshot floor.mjs <a copy of packages/isolate-host with its own dist> <limit> <runs> <guest.js> [N …]
// (a copy: `dist/index.js` starts `../dist/child.js`, so a second dist beside the package is not enough).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [host, limit, runs, guest, ...pads] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '../../../../..');
const acorn = createRequire(join(root, 'packages/runtime-js/package.json'))('acorn');
const ivm = createRequire(join(root, 'packages/isolate-host/package.json'))('isolated-vm');
const { runCode } = await import(pathToFileURL(join(resolve(host), 'dist/index.js')).href);
const text = readFileSync(guest, 'latin1');

function captured() {
  const ast = acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script' });
  const iife = ast.body.find((s) => s.expression?.type === 'CallExpression').expression.callee;
  const top = new Set();
  const bind = (p) => {
    if (p?.type === 'Identifier') top.add(p.name);
    for (const q of p?.properties ?? p?.elements ?? []) bind(q?.value ?? q?.argument ?? q);
  };
  for (const s of iife.body.body) {
    for (const d of s.declarations ?? []) bind(d.id);
    if (s.id) top.add(s.id.name);
  }
  const used = new Set();
  const walk = (n, depth) => {
    if (Array.isArray(n)) for (const x of n) walk(x, depth);
    if (typeof n?.type !== 'string') return;
    if (n.type === 'Identifier' && depth > 0 && top.has(n.name)) used.add(n.name);
    const d = /Function|ClassBody/.test(n.type) ? depth + 1 : depth;
    for (const k of Object.keys(n)) {
      const name =
        (n.type === 'MemberExpression' && k === 'property') ||
        (/Property|MethodDefinition/.test(n.type) && k === 'key');
      if (typeof n[k] === 'object' && (!name || n.computed)) walk(n[k], d);
    }
  };
  walk(iife.body.body, 0);
  return used.size;
}
const isolate = new ivm.Isolate({ memoryLimit: 256 });
isolate.compileScriptSync(text);
const heap = isolate.getHeapStatisticsSync();
console.log(
  `names ${captured()} bytes ${text.length} used_heap_size ${heap.used_heap_size} externally_allocated_size ${heap.externally_allocated_size}`,
);
const at = text.indexOf('\n') + 1;
for (const pad of ['0', ...pads]) {
  const comment = Number(pad) > 0 ? `/*${'x'.repeat(Number(pad) - 5)}*/\n` : '';
  writeFileSync(
    join(host, 'dist/guest.js'),
    text.slice(0, at) + comment + text.slice(at),
    'latin1',
  );
  let ok = 0;
  for (let i = 0; i < Number(runs); i++)
    if ((await runCode('console.log(1)', { memoryLimitMb: Number(limit) })).exitCode === 0) ok++;
  console.log(`+${pad} B: ${ok}/${runs} at ${limit} MiB`);
}
