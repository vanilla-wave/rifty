import type { NodeFileProgram } from './node-file-programs.ts';

// ADR-0594: an ES module entry whose evaluation is the only pending work ends as `node <file>`
// (warning + 13, `exitCode`, `'exit'`), and one awaiting real host work ends as before. Node's side:
// one answer in 20 plain runs and 20 beside a busy loop (2026-12-09).
export const unsettledTlaPrograms: readonly NodeFileProgram[] = [
  {
    name: 'tla-unsettled-entry',
    files: {
      'main.mjs': `import fs from 'node:fs'; console.log('a'); await new Promise(() => {}); fs.writeFileSync('after.txt', 'x');`,
    },
    argv: ['main.mjs'],
    witness: 'after.txt',
  },
  {
    name: 'tla-unsettled-dependency',
    files: {
      'main.mjs': `import './d.mjs'; console.log('main');`,
      'd.mjs': `console.log('d');\nawait new Promise(() => {});`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-unref-timer',
    files: {
      'main.mjs': `import fs from 'node:fs'; console.log('a'); await new Promise((r) => setTimeout(r, 200).unref()); fs.writeFileSync('after.txt', 'x'); console.log('b');`,
    },
    argv: ['main.mjs'],
    witness: 'after.txt',
  },
  {
    name: 'tla-abort-signal-timeout',
    files: {
      'main.mjs': `import fs from 'node:fs'; console.log('a'); await new Promise((r) => { AbortSignal.timeout(200).onabort = r; }); fs.writeFileSync('after.txt', 'x'); console.log('b');`,
    },
    witness: 'after.txt',
    argv: ['main.mjs'],
  },
  {
    name: 'tla-exit-code-first',
    files: { 'main.mjs': `process.exitCode = 3; console.log('a'); await new Promise(() => {});` },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-exit-listener',
    files: {
      'main.mjs': `process.on('exit', (c) => console.log('exit', c, process.exitCode)); await new Promise(() => {});`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-cjs-import-never-settles',
    files: {
      'main.js': `import('./d.mjs').then(() => require('fs').writeFileSync('after.txt', 'x')); console.log('sync end');`,
      'd.mjs': 'await new Promise(() => {});',
    },
    argv: ['main.js'],
    witness: 'after.txt',
  },
  {
    name: 'tla-unsettled-shell-line',
    files: { 'main.mjs': 'await new Promise(() => {});' },
    argv: ['main.mjs'],
    line: 'main.mjs',
  },
  // Must not break: awaits on real pending work.
  {
    name: 'tla-timer',
    files: { 'main.mjs': `await new Promise((r) => setTimeout(r, 20)); console.log('after');` },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-zlib',
    files: {
      'main.mjs': `import zlib from 'node:zlib'; import { promisify } from 'node:util'; import { pipeline } from 'node:stream/promises'; import { Readable, Writable } from 'node:stream';
const packed = await promisify(zlib.gzip)('hello');
console.log(String(await promisify(zlib.gunzip)(packed)));
const parts = [];
await pipeline(Readable.from(['a', 'b']), zlib.createGzip(), new Writable({ write(c, e, cb) { parts.push(c); cb(); } }));
console.log(String(await promisify(zlib.gunzip)(Buffer.concat(parts))));`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-compression-stream',
    files: {
      'main.mjs': `const source = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('hello')); c.close(); } });
const packed = source.pipeThrough(new CompressionStream('gzip'));
const text = await new Response(packed.pipeThrough(new DecompressionStream('gzip'))).text();
console.log(text);`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-message-channel',
    files: {
      'main.mjs': `const { port1, port2 } = new MessageChannel();
const got = new Promise((r) => { port1.onmessage = (e) => r(e.data); });
port2.postMessage('m');
console.log(await got);
port1.close();`,
    },
    argv: ['main.mjs'],
  },
  // Node refs a port while it has a 'message' listener; rifty cannot count that (ADR-0447), so a
  // program that made a MessageChannel or a Worker keeps its suspended evaluation held (§6).
  {
    name: 'tla-message-channel-native-sender',
    files: {
      'main.mjs': `const { port1, port2 } = new MessageChannel();
const got = new Promise((r) => { port1.onmessage = (e) => r(e.data); });
AbortSignal.timeout(200).onabort = () => port2.postMessage('m');
console.log(await got);
port1.close();`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-worker-port-unref',
    files: {
      'main.mjs': `import { Worker, MessageChannel } from 'node:worker_threads';
const { port1, port2 } = new MessageChannel();
const w = new Worker(new URL('./w.mjs', import.meta.url));
w.postMessage(port2, [port2]);
w.unref();
console.log(await new Promise((r) => { port1.onmessage = (e) => r(e.data); }));
port1.close();`,
      'w.mjs': `import { parentPort } from 'node:worker_threads';
parentPort.once('message', (port) => { setTimeout(() => { port.postMessage('hi'); port.close(); }, 200); });`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-worker-received-port-unref',
    files: {
      'main.mjs': `import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
const w = new Worker(new URL('./w.mjs', import.meta.url));
const [port] = await once(w, 'message');
w.unref();
console.log(await new Promise((r) => { port.onmessage = (e) => r(e.data); }));
port.close();`,
      'w.mjs': `import { parentPort, MessageChannel } from 'node:worker_threads';
const { port1, port2 } = new MessageChannel();
parentPort.postMessage(port1, [port1]);
setTimeout(() => { port2.postMessage('hi'); port2.close(); }, 200);`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-fs-read-stream',
    files: {
      'main.mjs': `import fs from 'node:fs'; import { once } from 'node:events';
fs.writeFileSync('in.txt', 'data');
let text = '';
const s = fs.createReadStream('in.txt', 'utf8').on('data', (c) => { text += c; });
await once(s, 'close');
console.log(text);`,
    },
    argv: ['main.mjs'],
  },
  // Declared (backlog runtime-js/esm-tla-marker-columns): the site marker adds no line; the
  // await's line, its operand's end line and a `for await`'s closing line report columns further
  // right; any other line is main's. no-COI marks no site.
  {
    name: 'tla-frame-await-line',
    files: {
      'main.mjs': `const at = () => new Error().stack.split('\\n')[2].trim();\nawait null;\nconsole.log(await at());`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-frame-next-line',
    files: {
      'main.mjs': `const at = () => new Error().stack.split('\\n')[2].trim();\nawait null;\nconsole.log(at());`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-frame-operand-end',
    files: {
      'main.mjs': `const at = () => new Error().stack.split('\\n')[2].trim();\nconst v = await Promise.resolve(\n  1\n); console.log(at(), v);`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-frame-operand-end-error',
    files: {
      'main.mjs': `await new Promise((r) =>\n  setTimeout(r, 1)); console.log(new Error('after').stack.split('\\n')[1].trim());`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-frame-for-await-close',
    files: {
      'main.mjs': `const at = () => new Error().stack.split('\\n')[2].trim();\nasync function* g() { yield 1; }\nfor await (const x of g()) {\n  void x;\n} console.log(at());`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-frame-for-await-body-await-close',
    files: {
      'main.mjs': `const at = () => new Error().stack.split('\\n')[2].trim();\nasync function* g() { yield 1; }\nfor await (const x of g()) {\n  await null; void x;\n} console.log(at());`,
    },
    argv: ['main.mjs'],
  },
  {
    name: 'tla-before-exit',
    files: {
      'main.mjs': `let r; process.on('beforeExit', () => { console.log('be'); r(); }); await new Promise((x) => { r = x; }); console.log('after');`,
    },
    argv: ['main.mjs'],
  },
];

/**
 * ADR-0594 §7 (declared, owner backlog runtime-js/no-coi-suspended-evaluation-holds): the no-COI
 * shared realm holds a suspended evaluation, as on main, so these never end there. Their record
 * is the compat line and the item; the unref'd shapes stay, pinned to their outcome.
 */
export const noCoiNeverEnding: ReadonlySet<string> = new Set([
  'tla-unsettled-entry',
  'tla-unsettled-dependency',
  'tla-exit-code-first',
  'tla-exit-listener',
  'tla-cjs-import-never-settles',
  'tla-unsettled-shell-line',
  'tla-before-exit',
]);
