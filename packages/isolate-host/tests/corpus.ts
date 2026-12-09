import finishedWebStream from '../../../tools/node-parity-runner/cases/stream/finished-web-stream.ts';
import utilAborted from '../../../tools/node-parity-runner/cases/util/aborted.case.ts';
import isNativeError from '../../../tools/node-parity-runner/cases/util/types-is-native-error.case.ts';
import isProxy from '../../../tools/node-parity-runner/cases/util/types-is-proxy.case.ts';
/**
 * The model-style `node -e` corpus (ADR-0557 §1), shared by
 * `runCode` parity and the custom-embedder parity of `@riftydev/isolate-guest`
 * (ADR-0558 §6). `parityView` is the one comparison: raw bytes,
 * except an uncaught-error row's stderr goes through the node-cli-eval
 * diagnostic projection.
 */
import {
  DROP_WASI_WARNING_JS,
  WASI_GUEST_JS,
} from '../../../tools/node-parity-runner/cases/wasi/guest.ts';
import { canonicalNodeCliEvalOutcome } from '../../../tools/node-parity-runner/src/node-cli-eval.ts';

export interface Row {
  readonly label: string;
  readonly code: string;
  /** Uncaught error: compare the canonical `[eval]` diagnostic, not internal frames. */
  readonly evalError?: true;
  /**
   * A declared ceiling this row hits (compat ❌ or ⚠️): the row stays
   * literal and runs as an expected failure, so a fix turns it red until promoted.
   */
  readonly ceiling?: string;
}

/**
 * Garbage enough to force several scavenges in any young generation isolated-vm sizes
 * (≤16 MiB). Stored to a global so it escapes: an optimized loop drops non-escaping
 * allocations, and when it tiers up depends on load (no GC → the report survives).
 */
export const GC_CHURN = 'for (let i = 0; i < 2e6; i++) globalThis.gcChurn = { i };';

/**
 * Samples of intrinsics a guest replaces, against the sink's contract (`stdio-streams.ts`: every line from `_write` to
 * the host is under `primordials-only.mjs`, `primordials-only.test.ts`): `[name, owner expression, key expression]`.
 */
const REPLACED: readonly (readonly [string, string, string])[] = [
  ['Buffer.from', 'Buffer', "'from'"],
  ['Buffer.concat', 'Buffer', "'concat'"],
  ['TextEncoder.prototype.encode', 'TextEncoder.prototype', "'encode'"],
  ['Uint8Array', 'globalThis', "'Uint8Array'"],
  ['%TypedArray%.prototype.set', 'Object.getPrototypeOf(Uint8Array.prototype)', "'set'"],
  ['String.prototype.charCodeAt', 'String.prototype', "'charCodeAt'"],
  ['Array.prototype.map', 'Array.prototype', "'map'"],
  ['Array.prototype[Symbol.iterator]', 'Array.prototype', 'Symbol.iterator'],
  ['Object.assign', 'Object', "'assign'"],
  ['WeakMap.prototype.get', 'WeakMap.prototype', "'get'"],
  ['WeakMap.prototype.set', 'WeakMap.prototype', "'set'"],
];
/** Accessors a guest redefines to throw: read inside captured functions (a species, a length), not by syntax. */
const REDEFINED: readonly (readonly [string, string, string])[] = [
  ['%TypedArray%.prototype.length', 'Object.getPrototypeOf(Uint8Array.prototype)', "'length'"],
  ['Uint8Array[Symbol.species]', 'Uint8Array', 'Symbol.species'],
  ['Uint8Array.prototype.constructor', 'Uint8Array.prototype', "'constructor'"],
  ['ArrayBuffer[Symbol.species]', 'ArrayBuffer', 'Symbol.species'],
];
/** Every stdio path, each write's throw kept in `caught`; `buf` made before the replacement. */
const PRINTS =
  "const caught = []; const t = (f) => { try { f() } catch (e) { caught.push(e.message) } }; t(() => console.log('log')); t(() => process.stdout.write('str\\n')); t(() => process.stdout.write(buf)); t(() => process.stdout.write('l\\u00e9\\n', 'latin1')); t(() => process.stdout.write('a\\n', 'ascii')); t(() => process.stdout.write('u\\n', 'utf16le')); t(() => process.stderr.write('err\\n')); t(() => console.error('cerr')); t(() => { process.stdout.cork(); process.stdout.write('c1\\n'); process.stdout.write('c2\\n', 'latin1'); process.stdout.uncork() });";
const AFTER = "console.log('after', caught.join()); setTimeout(() => console.log('timer'), 1)";
const replace = (o: string, k: string): string =>
  `const buf = Buffer.from('buf\\n'); const o = ${o}; const k = ${k}; const saved = o[k]; o[k] = function () { throw new Error('replaced') }; ${PRINTS}`;
const redefine = (o: string, k: string): string =>
  `const buf = Buffer.from('buf\\n'); const o = ${o}; const k = ${k}; const d = Object.getOwnPropertyDescriptor(o, k); Object.defineProperty(o, k, { get() { throw new Error('redefined') }, configurable: true }); ${PRINTS} if (d) Object.defineProperty(o, k, d); else delete o[k];`;

export const CORPUS: readonly Row[] = [
  {
    label: 'console-log-values',
    code: "console.log(1 + 1, 'a', { b: [1, { c: 2 }] }, [1, 2, 3], null, undefined, true, 1.5, -0, 10n)",
  },
  {
    label: 'console-format',
    code: "console.log('%s is %d (%j)', 'x', 5, { a: 1 }); console.info('info')",
  },
  {
    label: 'stdout-write-bytes',
    code: "process.stdout.write('x'); process.stdout.write(Buffer.from([0x79])); process.stdout.write(new Uint8Array([0x7a]))",
  },
  { label: 'stdout-utf8', code: "process.stdout.write('é€😀\\n'); console.log('ünï')" },
  {
    label: 'stderr-console',
    code: "console.error('err', 42); console.warn('warn'); process.stderr.write('raw')",
  },
  {
    label: 'interleaved-streams',
    code: "console.log('out1'); console.error('err1'); console.log('out2')",
  },
  { label: 'exit-code', code: "process.exitCode = 3; console.log('set')" },
  { label: 'exit-explicit', code: "console.log('a'); process.exit(7); console.log('b')" },
  {
    label: 'exit-event',
    code: "process.on('exit', (c) => console.log('exit', c)); console.log('body')",
  },
  {
    label: 'event-loop-order',
    code: "setTimeout(() => console.log('t200'), 200); setTimeout(() => console.log('t100'), 100); setImmediate(() => console.log('immediate')); Promise.resolve().then(() => console.log('micro')); queueMicrotask(() => console.log('qm')); process.nextTick(() => console.log('tick')); console.log('sync')",
  },
  {
    label: 'async-await',
    code: "(async () => { await new Promise((r) => setTimeout(r, 10)); console.log('awaited'); return 1 })().then((v) => console.log('then', v))",
  },
  {
    label: 'interval-cleared',
    code: 'let n = 0; const t = setInterval(() => { n++; if (n === 3) { clearInterval(t); console.log(n) } }, 2)',
  },
  {
    label: 'fs-roundtrip',
    code: "const fs = require('fs'); fs.mkdirSync('out/deep', { recursive: true }); fs.writeFileSync('out/a.txt', 'hello'); fs.appendFileSync('out/a.txt', ' world'); fs.writeFileSync('out/b.bin', Buffer.from([0, 255, 1])); console.log(fs.readFileSync('out/a.txt', 'utf8'), fs.readdirSync('out').sort(), fs.existsSync('nope'), fs.readFileSync('out/b.bin'), fs.statSync('out/a.txt').size, fs.statSync('out').isDirectory())",
  },
  {
    label: 'fs-promises',
    code: "const fsp = require('fs/promises'); (async () => { await fsp.writeFile('p.json', JSON.stringify({ k: [1, 2] })); const j = JSON.parse(await fsp.readFile('p.json', 'utf8')); console.log(j.k.length) })()",
  },
  {
    label: 'fs-enoent',
    code: "try { require('fs').readFileSync('missing.txt') } catch (e) { console.log(e.code, e.syscall, e.errno) }",
  },
  {
    label: 'buffer',
    code: "const b = Buffer.from('hello'); console.log(b.toString('base64'), b.toString('hex'), Buffer.concat([b, Buffer.from('!')]).toString(), b, b.length, Buffer.byteLength('é'), Buffer.from('aGk=', 'base64').toString())",
  },
  {
    label: 'path-util',
    code: "const path = require('node:path'); const util = require('util'); console.log(path.join('/a', '../b', 'c.txt'), path.extname('x.tar.gz'), path.basename('/q/w.e', '.e'), util.format('%s=%d', 'n', 5), util.inspect(new Map([[1, { a: [1, 2] }]])), util.inspect(new Set(['x'])), util.isDeepStrictEqual({ a: 1 }, { a: 1 }))",
  },
  {
    label: 'crypto-hash',
    code: "const crypto = require('crypto'); console.log(crypto.createHash('sha256').update('abc').digest('hex'), crypto.createHash('md5').update('abc').digest('base64'), crypto.createHmac('sha1', 'k').update('d').digest('hex'))",
  },
  {
    label: 'events',
    code: "const EventEmitter = require('events'); const e = new EventEmitter(); e.once('x', (v) => console.log('got', v)); console.log(e.emit('x', 1), e.emit('x', 2), e.listenerCount('x'))",
  },
  {
    label: 'cjs-scope',
    code: 'console.log(typeof require, typeof module, typeof exports, __filename, typeof __dirname, this === module.exports, require.main === undefined)',
  },
  {
    label: 'compute',
    code: "let s = 0; for (let i = 0; i < 1e6; i++) s += i; console.log(s, [3, 1, 2].sort(), Math.max(...[3, 9, 2]), 'abc'.padStart(6, '*'), new Date(0).toISOString(), JSON.stringify({ a: [1, { b: null }] }, null, 2))",
  },
  {
    label: 'text-codec',
    code: "const enc = new TextEncoder().encode('añ€😀'); console.log(enc, new TextDecoder().decode(enc), new TextDecoder().decode(new Uint8Array([0xff, 0x61])))",
    ceiling:
      'util.inspect: typed-array header and >6-element grouping (runtime-js/util-surface-completions)',
  },
  {
    label: 'base64-globals',
    code: "console.log(btoa('hello'), atob('aGVsbG8='))",
  },
  {
    label: 'esm-top-level-await',
    code: "await Promise.resolve(); console.log('tla', typeof require)",
    ceiling: 'node -e ESM syntax detection (runtime-js/node-cli-esm-eval-context)',
  },
  {
    label: 'esm-static-import',
    code: "import fs from 'node:fs'; import { join } from 'node:path'; fs.writeFileSync('m.txt', 'esm'); console.log(fs.readFileSync(join('.', 'm.txt'), 'utf8'))",
    ceiling: 'node -e ESM syntax detection (runtime-js/node-cli-esm-eval-context)',
  },
  {
    // Kept literal: Node loads the module; here `import()` ends the run (ADR-0557 §5).
    label: 'dynamic-import',
    code: "import('node:fs').then((m) => console.log(typeof m.readFileSync, typeof m.default.writeFileSync))",
    ceiling: 'import() ends the run (ADR-0557 §5)',
  },
  {
    // Invariant only: the oracle's umask depends on its environment.
    label: 'process-umask-invariant',
    code: "const fs = require('fs'), m = process.umask(), perm = (p) => fs.statSync(p).mode & 0o777; fs.mkdirSync('u/r', { recursive: true }); fs.writeFileSync('u/f', 'x'); console.log(typeof m, perm('u/f') === (0o666 & ~m), perm('u') === (0o777 & ~m), perm('u/r') === (0o777 & ~m), process.umask(m) === m, process.umask(m.toString(8)) === m, process.umask() === m)",
  },
  {
    label: 'process-umask-invalid-args',
    code: "for (const a of [null, true, 10n, () => 0, 1.5, -1, 2 ** 32, '77777777777', '8', ' 22']) { try { process.umask(a); console.log('accepted') } catch (e) { console.log(e.name, e.code, e.message) } }",
  },
  {
    label: 'timer-delay-coercion',
    code: "for (const d of [1n, Symbol('s')]) { try { setTimeout(() => {}, d); console.log('ran') } catch (e) { console.log(e.name + ': ' + e.message) } } setTimeout(() => console.log('string delay'), '5')",
  },
  {
    // Kept literal: Node also prints a TimeoutOverflowWarning on stderr.
    label: 'timer-delay-out-of-range',
    code: "setTimeout(() => console.log('t'), 2 ** 31); const t = setInterval(() => { console.log('i'); clearInterval(t) }, 3e9)",
    ceiling: 'Timeout*Warning (runtime-js/timeout-delay-warnings)',
  },
  {
    // Node re-arms an interval after its callback ran: ticks never pile up
    // (backlog distribution/isolate-host-timer-fire-backpressure).
    label: 'slow-interval-keeps-pace',
    code: 'let n = 0; const t0 = Date.now(); const iv = setInterval(() => { n++; const e = Date.now() + 10; while (Date.now() < e); }, 1); setTimeout(() => { clearInterval(iv); console.log(Date.now() - t0 < 3000, n < 150) }, 1000)',
  },
  {
    // Node re-arms from the tick's start: a 150 ms callback every 200 ms starts ~200 ms apart
    // (re-arming from its end: ~350). Gaps, not counts: a loaded machine stretches both alike.
    label: 'interval-keeps-its-period',
    code: 'const s = []; const iv = setInterval(() => { s.push(Date.now()); if (s.length === 4) { clearInterval(iv); const g = [s[2] - s[1], s[3] - s[2]].sort((a, b) => a - b); console.log(g[0] < 275) } const e = Date.now() + 150; while (Date.now() < e); }, 200)',
  },
  {
    // Never early: Node's `setInterval(f, 10)` averages ≥ 10 ms between ticks (~11.5 here).
    label: 'interval-never-early',
    code: 'const t = []; let p = performance.now(); const iv = setInterval(() => { const n = performance.now(); t.push(n - p); p = n; if (t.length === 20) { clearInterval(iv); console.log(t.slice(1).reduce((a, b) => a + b) / 19 >= 9.8) } }, 10)',
  },
  {
    label: 'interval-storm',
    code: "let n = 0; const ts = []; for (let i = 0; i < 20000; i++) ts.push(setInterval(() => { n++ }, 1)); setTimeout(() => { ts.forEach(clearInterval); console.log('done', n > 0) }, 1000)",
  },
  {
    label: 'os-tmpdir-is-writable',
    code: "const fs = require('fs'), p = require('path').join(require('os').tmpdir(), 'x-' + process.pid); fs.writeFileSync(p, 'tmp'); console.log(fs.readFileSync(p, 'utf8')); fs.rmSync(p)",
  },
  {
    label: 'builtin-module-globals',
    code: "console.log(path.join('a', 'b'), typeof fs.readFileSync, util.format('%d', 1), path === require('path'), typeof crypto.createHash); path = 5; console.log(path)",
  },
  {
    // Node's %s branch: String() unless the toString/toPrimitive is a V8 built-in's.
    label: 'util-format-percent-s',
    code: "const f = (v) => { try { return util.format('%s', v) } catch (e) { return 'throw ' + e.message } }, c = (n) => new ({ [n]: class { toString() { return 'S' } } })[n](); console.log([{ toString() { return 'o' } }, new (class { toString() { return 'A' } })(), { [Symbol.toPrimitive]: () => 'p' }, { [Symbol.toPrimitive]() { throw new Error('PRIM') } }, -0, 1n, Buffer.from('ab'), new Uint8Array([1, 2]), new Date(0), { a: { b: 1 } }, [1, [2, [3]]], new Map([[1, 2]]), c('Buffer'), c('URL'), c('TextEncoder'), c('SharedArrayBuffer'), c('Document'), c('Error'), c('Map'), c('Iterator')].map(f).join(' | '))",
  },
  {
    // A prototype walk ending in null (a getPrototypeOf trap) is inspected, as Node (the guest has no vm).
    label: 'util-format-percent-s-null-chain-end',
    code: "const p = (v) => new Proxy(v, { getPrototypeOf() { return null } }); console.log([p([1]), p([1, [2]]), p({ a: 1 })].map((v) => { try { return util.format('%s', v) } catch (e) { return 'throw ' + e.message } }).join(' | ')); try { http.validateHeaderName(p([])) } catch (e) { console.log(e.code, e.message) }",
  },
  {
    // Node reads a Proxy's target without traps: `{ a: 1 }` and its ERR_INVALID_HTTP_TOKEN.
    label: 'util-format-percent-s-throwing-trap',
    code: "const g = new Proxy({ a: 1 }, { get(t, k, r) { if (k === 'toString') throw new Error('GET'); return Reflect.get(t, k, r) } }); try { console.log(util.format('%s', g)) } catch (e) { console.log('throw', e.message) } try { http.validateHeaderName(g) } catch (e) { console.log(e.code, e.message) }",
    ceiling: 'a throwing Proxy trap throws in %s (backlog/runtime-js/format-inspect-proxy-traps)',
  },
  { label: 'throw-sync', code: "console.log('before'); throw new Error('boom')", evalError: true },
  { label: 'reject-unhandled', code: "Promise.reject(new Error('rej'))", evalError: true },
  // Each promise origin, rejected unhandled, then a GC forced by allocation in the
  // same task (no clock): isolated-vm drops the report (compat ⚠️). 0 reports in
  // 320 runs each, 16 concurrent under CPU load (2026-11-19).
  ...Object.entries({
    'reject-then-gc': "Promise.reject(new Error('rej'));",
    'reject-new-promise-then-gc': "new Promise((_, r) => r(new Error('rej')));",
    'reject-async-fn-then-gc': "(async () => { throw new Error('rej') })();",
    'reject-in-timer-then-gc': "setTimeout(() => { Promise.reject(new Error('rej')); ALLOC }, 1);",
  }).map(
    ([label, head]): Row => ({
      label,
      code: head.includes('ALLOC') ? head.replace('ALLOC', GC_CHURN) : `${head} ${GC_CHURN}`,
      evalError: true,
      ceiling:
        'isolated-vm drops an unhandled rejection a GC collects before its task ends (distribution/isolate-host-unhandled-rejection-lost-to-gc)',
    }),
  ),
  // A handled rejection survives the GC (the compat workaround: `parity.test.ts`).
  {
    label: 'reject-caught-then-gc',
    code: `Promise.reject(new Error('rej')).catch(() => console.log('caught')); ${GC_CHURN}`,
  },
  {
    // The workaround's twin for both lanes (`parity.test.ts` runs the compat snippet
    // verbatim on runCode; `e.message` here because rifty's stack frames differ).
    label: 'reject-caught-exit-code-then-gc',
    code: `(async () => { throw new Error('rej') })().catch((e) => { console.error(e.message); process.exitCode = 1 }); ${GC_CHURN}`,
  },
  // A natural exit's 'exit' listeners: Node then drains their microtasks and rejections,
  // and reads the status (`exitCode ?? 0`; a fatal there `exitCode ?? 1`) after. After
  // `exit()` or a fatal it processes neither.
  ...Object.entries({
    'reject-in-exit-listener': "process.on('exit', () => { Promise.reject(new Error('rej')) })",
    'async-throw-in-exit-listener': "process.on('exit', async () => { throw new Error('rej') })",
    'reject-in-then-in-exit-listener':
      "process.on('exit', () => { Promise.resolve().then(() => Promise.reject(new Error('rej'))) })",
    'reject-in-exit-listener-twice':
      "process.on('exit', () => { Promise.reject(new Error('rej')); Promise.reject(new Error('two')) })",
    'reject-in-exit-listener-before-another-listener':
      "process.on('exit', () => { Promise.reject(new Error('rej')) }); process.on('exit', () => console.log('second'))",
    'reject-in-exit-listener-output-after':
      "process.on('exit', () => { Promise.reject(new Error('rej')); Promise.resolve().then(() => console.log('mt')) })",
    'reject-in-exit-listener-exit-code-preset':
      "process.on('exit', (c) => { console.log('exit', c, process.exitCode); Promise.reject(new Error('rej')) }); process.exitCode = 4",
    'reject-in-exit-listener-exit-code-zero':
      "process.on('exit', () => { Promise.reject(new Error('rej')) }); process.exitCode = 0",
    'reject-in-exit-listener-exit-code-in-microtask':
      "process.on('exit', () => { Promise.resolve().then(() => { process.exitCode = 6; Promise.reject(new Error('rej')) }) })",
    'reject-in-exit-listener-caught-from-timer':
      "process.on('exit', () => { const p = Promise.reject(new Error('rej')); setTimeout(() => p.catch(() => {}), 0) })",
    'reject-in-exit-listener-timer-armed':
      "process.on('exit', () => { setTimeout(() => console.log('t'), 0); Promise.reject(new Error('rej')) })",
    'reject-in-exit-listener-after-fatal':
      "process.on('exit', () => { Promise.reject(new Error('rej')) }); setTimeout(() => { throw new Error('x') }, 1)",
  }).map(([label, code]): Row => ({ label, code, evalError: true })),
  ...Object.entries({
    'reject-in-exit-listener-caught':
      "process.on('exit', () => { Promise.reject(new Error('rej')).catch(() => console.log('caught')) })",
    'reject-in-exit-listener-caught-in-microtask':
      "process.on('exit', () => { const p = Promise.reject(new Error('rej')); queueMicrotask(() => p.catch(() => console.log('late-caught'))) })",
    'reject-in-exit-listener-unhandled-rejection-listener':
      "process.on('unhandledRejection', (r) => console.log('UR', r.message)); process.on('exit', () => { Promise.reject(new Error('rej')) })",
    'reject-in-exit-listener-unhandled-rejection-listener-exit-code':
      "process.on('unhandledRejection', (r) => { console.log('UR', r.message); process.exitCode = 7 }); process.on('exit', () => { Promise.reject(new Error('rej')) })",
    'reject-in-exit-listener-unhandled-rejection-listener-rejects':
      "let n = 0; process.on('unhandledRejection', (r) => { console.log('UR', r.message); if (n++ < 2) Promise.reject(new Error('again' + n)) }); process.on('exit', () => { Promise.reject(new Error('rej')) })",
    'reject-in-exit-listener-uncaught-exception-listener':
      "process.on('uncaughtException', (e) => console.log('UE', e.message)); process.on('exit', () => { Promise.reject(new Error('rej')) })",
    'reject-in-exit-listener-then-exit-in-microtask':
      "process.on('exit', () => { Promise.reject(new Error('rej')); Promise.resolve().then(() => process.exit(5)) })",
    'reject-in-exit-listener-after-exit':
      "process.on('exit', () => { Promise.reject(new Error('rej')) }); process.exit(3)",
    'reject-in-exit-listener-after-exit-in-then':
      "process.on('exit', () => { Promise.reject(new Error('rej')) }); Promise.resolve().then(() => process.exit(3))",
  }).map(([label, code]): Row => ({ label, code })),
  // A guest's throwing `Function.prototype.bind`: the keepalive state is made at load (PR #485),
  // so neither the eval's own ref nor a timer's reads it (was exit 1 at `keepaliveState`). Through
  // `process.stdout.write`: Node's `console.log` drops its line with `bind` replaced, rifty's prints it.
  {
    label: 'bind-thrower-then-log',
    code: "Function.prototype.bind = function () { throw new Error('b') }; process.stdout.write('1\\n')",
  },
  {
    label: 'bind-thrower-then-timer',
    code: "Function.prototype.bind = function () { throw new Error('b') }; setTimeout(() => process.stdout.write('2\\n'), 1)",
  },
  // A terminal from work the synchronous run queued, before any later task.
  { label: 'exit-in-then', code: 'Promise.resolve().then(() => process.exit(3))' },
  {
    label: 'exit-after-async-main',
    code: "async function main() { console.log('work') } main().then(() => process.exit(0))",
  },
  {
    label: 'exit-in-catch',
    code: "Promise.reject(new Error('x')).catch(() => process.exit(1))",
  },
  { label: 'exit-in-finally', code: 'Promise.resolve().finally(() => process.exit(4))' },
  { label: 'exit-in-queue-microtask', code: 'queueMicrotask(() => process.exit(3))' },
  {
    label: 'exit-in-nested-microtasks',
    code: 'Promise.resolve().then(() => Promise.resolve().then(() => queueMicrotask(() => process.exit(5))))',
  },
  {
    label: 'exit-in-microtask-with-live-handles',
    code: "setTimeout(() => console.log('late'), 50); setInterval(() => {}, 1000); Promise.resolve().then(() => process.exit(2))",
  },
  {
    label: 'exit-in-microtask-with-ripe-timers',
    code: "setTimeout(() => console.log('timer'), 0); setInterval(() => console.log('interval'), 1); setImmediate(() => console.log('immediate')); Promise.resolve().then(() => process.exit(2))",
  },
  {
    label: 'exit-in-microtask-after-output',
    code: "process.on('exit', (c) => console.log('exit', c)); console.log('before'); console.error('err'); Promise.resolve().then(() => { process.exit(6); console.log('after-exit') })",
  },
  {
    label: 'exit-in-microtask-exit-code',
    code: 'process.exitCode = 9; Promise.resolve().then(() => process.exit())',
  },
  {
    label: 'exit-in-microtask-skips-queued-microtask',
    code: "Promise.resolve().then(() => process.exit(0)); Promise.resolve().then(() => console.log('queued'))",
  },
  {
    label: 'exit-in-microtask-skips-queued-stderr',
    code: "Promise.resolve().then(() => process.exit(1)); Promise.resolve().then(() => console.error('queued'))",
  },
  {
    label: 'exit-listener-queues-microtask',
    code: "process.on('exit', () => queueMicrotask(() => console.log('late'))); Promise.resolve().then(() => process.exit(0))",
  },
  // At a natural exit Node still runs what its 'exit' listeners queue; after exit() it does not.
  {
    label: 'exit-listener-microtask-natural',
    code: "process.on('exit', () => { console.log('exit'); Promise.resolve().then(() => console.log('late')) })",
  },
  {
    label: 'exit-listener-queue-microtask-stderr-natural',
    code: "process.on('exit', () => queueMicrotask(() => console.error('late')))",
  },
  {
    label: 'exit-listener-async-natural',
    code: "process.on('exit', async () => { console.log('a'); await null; console.log('b') })",
  },
  {
    label: 'exit-listener-microtask-explicit',
    code: "process.on('exit', () => { console.log('exit'); Promise.resolve().then(() => console.log('late')) }); Promise.resolve().then(() => process.exit(3))",
  },
  {
    label: 'exit-in-exit-listener-at-natural-exit-queued-microtask',
    code: "process.on('exit', () => { Promise.resolve().then(() => console.log('late')); process.exit(3) })",
  },
  {
    label: 'exit-listener-microtask-chain-natural',
    code: "process.on('exit', () => { Promise.resolve().then(() => console.log('a1')).then(() => console.log('a2')).then(() => console.log('a3')) })",
  },
  {
    label: 'exit-listener-async-awaits-natural',
    code: "process.on('exit', async () => { console.log('a'); await null; console.log('b'); await null; console.log('c'); await null; console.log('d') })",
  },
  // Node queues no nextTick once exiting (its stream callbacks included): none decides the status.
  {
    label: 'exit-listener-next-tick-natural',
    code: "process.on('exit', () => process.nextTick(() => console.log('nt')))",
  },
  {
    label: 'exit-listener-next-tick-exit-natural',
    code: "process.on('exit', () => { process.nextTick(() => process.exit(4)) })",
  },
  {
    label: 'exit-listener-next-tick-exit-code-natural',
    code: "process.on('exit', () => { process.nextTick(() => { process.exitCode = 5 }) })",
  },
  {
    label: 'exit-listener-next-tick-reject-natural',
    code: "process.on('exit', () => { process.nextTick(() => Promise.reject(new Error('t'))) })",
  },
  {
    label: 'exit-listener-stdout-write-callback-natural',
    code: "process.on('exit', () => { process.stdout.write('x\\n', () => { process.exitCode = 2 }) })",
  },
  {
    label: 'exit-listener-stream-finish-natural',
    code: "process.on('exit', () => { const s = new stream.PassThrough(); s.on('finish', () => { process.exitCode = 3 }); s.end('x') })",
  },
  {
    label: 'exit-listener-stream-data-natural',
    code: "process.on('exit', () => { stream.Readable.from(['a']).on('data', (d) => { console.log('data', String(d)); process.exit(4) }) })",
  },
  {
    label: 'exit-listener-rejection-listener-next-tick-rejects-natural',
    code: "process.on('unhandledRejection', () => { process.nextTick(() => Promise.reject(new Error('again'))) }); process.on('exit', () => { Promise.reject(new Error('rej')) })",
  },
  {
    label: 'exit-listener-queue-microtask-exit-natural',
    code: "process.on('exit', () => { queueMicrotask(() => process.exit(4)) })",
  },
  // `process._exiting` is Node's flag: a natural exit emits 'exit' whatever it holds, and
  // cleared there it lets a tick run, as in Node (PR #486 review round 2).
  {
    label: 'exit-listener-clears-exiting-flag-natural',
    code: "process.on('exit', (c) => console.log('exit', c)); console.log(process._exiting); process.on('exit', () => { console.log(process._exiting); process._exiting = 0; process.nextTick(() => console.log('tick', process._exiting)) })",
  },
  // A throw no fatal terminal took ends with Node's fatal status, `exitCode ?? 1` (PR #486
  // review round 3; was always 1).
  {
    label: 'exit-listener-throw-after-exit',
    code: "process.on('exit', () => { throw new Error('t') }); process.exit(3)",
    evalError: true,
  },
  {
    label: 'exit-listener-exit-code-after-fatal',
    code: "process.on('exit', () => { process.exitCode = 5 }); throw new Error('x')",
    evalError: true,
  },
  {
    label: 'exiting-set-exit-code-then-throw',
    code: "process._exiting = true; process.exitCode = 5; throw new Error('t')",
    evalError: true,
  },
  // `nextTick` reads `_exiting` with no intrinsic a guest can replace, as Node (PR #486
  // review round 4: a lying `Reflect.get` or `Boolean` dropped the tick, a throwing one threw).
  {
    label: 'next-tick-reflect-get-replaced',
    code: "const g = Reflect.get; Reflect.get = function (t, k, r) { if (k === '_exiting') return true; return g.apply(this, arguments) }; process.nextTick(() => console.log('tick'))",
  },
  {
    label: 'next-tick-reflect-get-replaced-restored',
    code: "const g = Reflect.get; Reflect.get = function (t, k, r) { if (k === '_exiting') return true; return g.apply(this, arguments) }; process.nextTick(() => console.log('L|tick')); Reflect.get = g",
  },
  {
    label: 'next-tick-boolean-replaced',
    code: "const B = globalThis.Boolean; globalThis.Boolean = () => true; process.nextTick(() => console.log('tick')); globalThis.Boolean = B",
  },
  {
    label: 'next-tick-reflect-get-throws',
    code: "const g = Reflect.get; Reflect.get = () => { throw new Error('RG') }; process.nextTick(() => console.log('tick')); Reflect.get = g",
  },
  {
    label: 'exit-listener-next-tick-reflect-get-false',
    code: "process.on('exit', () => { const g = Reflect.get; Reflect.get = (t, k, r) => (k === '_exiting' ? false : g(t, k, r)); process.nextTick(() => { process.exitCode = 9 }) })",
  },
  // A fatal's status is its 'exit' listeners' `exitCode ?? 1`; a microtask they queue does not
  // change it (round 4: `undefined` there read as "no fatal" — exit 0 after a crash).
  {
    label: 'fatal-exit-listener-clears-exit-code-microtask-sets',
    code: "process.on('exit', () => { process.exitCode = undefined; queueMicrotask(() => { process.exitCode = 0 }) }); throw new Error('boom')",
    evalError: true,
  },
  {
    label: 'fatal-exit-listener-clears-exit-code-microtask-sets-8',
    code: "process.on('exit', () => { process.exitCode = undefined; queueMicrotask(() => { process.exitCode = 8 }) }); throw new Error('boom')",
    evalError: true,
  },
  // A throw out of a natural exit's 'exit' is an uncaught exception; handled, the process ends with
  // no drain (round 5).
  {
    label: 'exit-listener-throw-handled',
    code: "process.on('uncaughtException', (e, o) => console.log('caught', e.message, o)); process.on('exit', (c) => { console.log('exit', c); queueMicrotask(() => { console.log('mt'); process.exitCode = 9 }); throw new Error('in') })",
  },
  {
    label: 'next-tick-non-function',
    code: "try { process.nextTick(5) } catch (e) { console.log(e.name, e.code, e.message) } process.on('exit', () => { try { process.nextTick() } catch (e) { console.log(e.code, e.message) } })",
  },
  {
    label: 'exit-listener-microtask-exit-code-natural',
    code: "process.on('exit', () => { Promise.resolve().then(() => { process.exitCode = 6 }) })",
  },
  {
    label: 'exit-listener-microtask-exit-natural',
    code: "process.on('exit', () => { Promise.resolve().then(() => process.exit(4)).then(() => console.log('after')) })",
  },
  {
    label: 'exit-listener-microtask-after-fatal',
    code: "process.on('exit', () => queueMicrotask(() => console.log('late'))); setTimeout(() => { throw new Error('x') }, 1)",
    evalError: true,
    ceiling:
      "a microtask an 'exit' listener queues on a fatal still prints (runtime-js/node-eval-queued-exit-overrides-pending-fatal)",
  },
  {
    label: 'exit-in-next-tick',
    code: "process.nextTick(() => process.exit(4)); process.nextTick(() => console.log('queued'))",
  },
  {
    label: 'throw-in-queue-microtask',
    code: "queueMicrotask(() => { throw new Error('qm') })",
    evalError: true,
  },
  {
    label: 'throw-primitive-in-queue-microtask',
    code: 'queueMicrotask(() => { throw 1 })',
    evalError: true,
    ceiling: 'uncaught non-Error throw rendering (runtime-js/node-eval-non-error-throw-rendering)',
  },
  {
    label: 'throw-in-timer',
    code: "setTimeout(() => { throw new Error('late') }, 1)",
    evalError: true,
  },
  // A timer due in the throwing timer's turn never runs: its `exit(0)` cannot clear the fatal.
  {
    label: 'throw-in-timer-queued-exit-zero',
    code: "setTimeout(() => { throw new Error('x') }); setTimeout(() => process.exit(0))",
    evalError: true,
  },
  {
    label: 'type-error',
    code: 'const o = undefined; o.x',
    evalError: true,
    ceiling:
      'node -e diagnostic header for a non-throw error (runtime-js/node-eval-non-throw-diagnostic-header)',
  },
  {
    // No stdin here (Node: `stdio[0]` 'ignore'): a node:wasi guest's fd 0 read is EOF, and its
    // fd 1/2 writes reach stdout/stderr as bytes.
    label: 'wasi-guest-stdio-no-stdin',
    code: `${DROP_WASI_WARNING_JS}${WASI_GUEST_JS}
const text = (s) => [...new TextEncoder().encode(s)];
const errnos = runGuest({}, [
  { echo: [0, 1, 16] },
  { write: 1, bytes: text('guest-out\\n') },
  { write: 2, bytes: text('guest-err\\n') },
]);
console.log(JSON.stringify(errnos));`,
  },
  // `process.stdout`/`stderr` are Node's piped stdio: a `net.Socket`, writes complete in the call, `end()` shuts the pipe.
  {
    label: 'stdio-pipe-shape',
    code: "const s = process.stdout; const net = require('net'); console.log([s instanceof net.Socket, s.constructor.name, s._type, s.fd, s._isStdio, s.isTTY, s.columns, s.readable, s.writable, s.writableHighWaterMark, s.destroySoon === s.destroy, s._destroy.name, process.stderr instanceof net.Socket, process.stderr.fd].join())",
  },
  {
    label: 'stdio-end-then-console',
    code: "process.stdout.end('a\\n'); console.log('b'); process.stdout.on('finish', () => process.stderr.write('finish ' + process.stdout.writableFinished + '\\n')); process.stdout.on('close', () => process.stderr.write('close ' + process.stdout.writableEnded + ' ' + process.stdout.writable + '\\n')); process.stderr.write('ended ' + process.stdout.writableEnded + '\\n')",
  },
  {
    label: 'stdio-destroy-keeps-fd',
    code: "process.stdout.destroy(); console.log('after destroy', process.stdout.destroyed, process.stdout.writable); setTimeout(() => console.log('later'), 1)",
  },
  {
    label: 'stdio-pipeline-into-stdout',
    code: "const { pipeline, Readable } = require('stream'); pipeline(Readable.from(['p\\n', 'q\\n']), process.stdout, (e) => process.stderr.write('cb ' + e + ' ' + process.stdout.writableEnded + '\\n'))",
  },
  {
    label: 'stdio-write-callback-order',
    code: "const order = []; process.stdout.write('x\\n', () => order.push('cb')); order.push('sync'); process.nextTick(() => order.push('tick')); Promise.resolve().then(() => order.push('micro')); setImmediate(() => console.log(order.join()))",
  },
  {
    label: 'stdio-backpressure-drain',
    code: "const ok = process.stdout.write('z'.repeat(70000)); process.stdout.once('drain', () => console.error('drain')); console.error('returned', ok, process.stdout.writableLength, process.stdout.writableNeedDrain)",
  },
  {
    label: 'stdio-patched-write-sees-console',
    code: "const write = process.stdout.write; const seen = []; process.stdout.write = function (c, ...a) { seen.push(String(c)); return write.call(this, c, ...a) }; console.log('x', 1); console.info('y'); process.stdout.write = write; console.error(JSON.stringify(seen))",
  },
  // Observed on events, never after a timer: whether the shutdown completes before a short timer depends on load (PR #632, merge queue).
  {
    label: 'stdio-end-twice',
    code: "const s = process.stdout; const log = (m) => process.stderr.write(m + ' ' + s.writable + '\\n'); s.on('error', (e) => log('error ' + e.code)); s.end(); s.end(() => log('second end cb')); log('sync'); s.on('finish', () => log('finish')); s.on('close', () => log('close'))",
  },
  {
    label: 'stdio-interleave-at-exit',
    code: "console.log('a'); process.stderr.write('b\\n'); console.error('c'); process.stdout.write('d\\n'); process.nextTick(() => console.log('e')); queueMicrotask(() => process.stderr.write('f\\n')); process.on('exit', () => console.log('g')); setTimeout(() => { console.log('h'); process.exit(3); console.log('i') }, 1)",
  },
  {
    label: 'stdio-cork-uncork',
    code: "process.stdout.cork(); process.stdout.write('1'); process.stdout.write('2'); process.nextTick(() => { process.stdout.uncork(); console.log('3') })",
  },
  // A write after `end()`, three phases: before the shutdown completes the stream refuses it (`write after end`), the fd
  // takes it; at 'finish' (shutdown done) the stream `write after end`, the fd `EPIPE`; after 'close' (`dummyDestroy`
  // reset the stream) both `EPIPE`. Chained on events: a short timer races the shutdown.
  {
    label: 'stdio-write-after-end stream, the same turn',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => process.stdout.write('c\\n', (e) => console.error(m, 'cb', e && e.code)); process.stdout.end('a\\n'); w('sync')",
  },
  {
    label: 'stdio-write-after-end stream, finish',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => process.stdout.write('c\\n', (e) => console.error(m, 'cb', e && e.code)); process.stdout.end('a\\n'); process.stdout.once('finish', () => w('finish'))",
  },
  {
    label: 'stdio-write-after-end stream, close',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => process.stdout.write('c\\n', (e) => console.error(m, 'cb', e && e.code)); process.stdout.end('a\\n'); process.stdout.once('close', () => w('close'))",
  },
  {
    label: 'stdio-write-after-end stream, an immediate after finish',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => process.stdout.write('c\\n', (e) => console.error(m, 'cb', e && e.code)); process.stdout.end('a\\n'); process.stdout.once('finish', () => setImmediate(() => w('immediate')))",
  },
  {
    label: 'stdio-write-after-end fs.writeSync(1), the same turn',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => { try { require('fs').writeSync(1, 'c\\n'); console.error(m, 'written') } catch (e) { console.error(m, e.code, e.syscall, e.errno, e.message) } }; process.stdout.end('a\\n'); w('sync')",
  },
  // The fd a tick and a microtask after the shutdown's request (`_final`, inside `end()`), before its completion: written.
  {
    label: 'stdio-write-after-end fs.writeSync(1), shutdown requested, not done',
    code: "const fs = require('fs'); process.stdout.end('a\\n'); process.nextTick(() => fs.writeSync(1, 'c\\n')); queueMicrotask(() => process.nextTick(() => fs.writeSync(1, 'c\\n')))",
  },
  {
    label: 'stdio-write-after-end fs.writeSync(1), finish',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => { try { require('fs').writeSync(1, 'c\\n'); console.error(m, 'written') } catch (e) { console.error(m, e.code, e.syscall, e.errno, e.message) } }; process.stdout.end('a\\n'); process.stdout.once('finish', () => w('finish'))",
  },
  {
    label: 'stdio-write-after-end fs.writeSync(1), close',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => { try { require('fs').writeSync(1, 'c\\n'); console.error(m, 'written') } catch (e) { console.error(m, e.code, e.syscall, e.errno, e.message) } }; process.stdout.end('a\\n'); process.stdout.once('close', () => w('close'))",
  },
  {
    label: 'stdio-write-after-end fs.writeSync(1), an immediate after finish',
    code: "process.stdout.on('error', (e) => console.error('error', e.code, e.syscall, e.errno, e.message)); const w = (m) => { try { require('fs').writeSync(1, 'c\\n'); console.error(m, 'written') } catch (e) { console.error(m, e.code, e.syscall, e.errno, e.message) } }; process.stdout.end('a\\n'); process.stdout.once('finish', () => setImmediate(() => w('immediate')))",
  },
  // The sink reads nothing a guest replaces after start: Node prints all of it. Samples, not the contract.
  ...REPLACED.map(
    ([name, o, k]): Row => ({
      label: `stdio-sink-replaced ${name}`,
      code: `${replace(o, k)} o[k] = saved; ${AFTER}`,
    }),
  ),
  ...REDEFINED.map(
    ([name, o, k]): Row => ({
      label: `stdio-sink-redefined ${name}`,
      code: `${redefine(o, k)} ${AFTER}`,
    }),
  ),
  {
    label: 'stdio-sink-replaced Buffer.from, fatal report',
    code: `${replace('Buffer', "'from'")} throw new Error('boom')`,
    evalError: true,
  },
  // Node's `handleWriteReq` sends a non-native spelling through the live `Buffer.from`: replaced, Node's stdout sticks too.
  {
    label: 'stdio-sink-replaced Buffer.from, a hex write',
    code: "const saved = Buffer.from; Buffer.from = () => { throw new Error('replaced') }; let caught = ''; try { process.stdout.write('6869', 'hex') } catch (e) { caught = e.message } Buffer.from = saved; process.stdout.write('later\\n'); require('fs').writeSync(2, `caught ${caught} writing ${process.stdout._writableState.writing} ${process.stdout.writableLength}\\n`)",
  },
  // Node's `writev` parses an encoding in any case and encodes it natively: a corked `'UTF8'` meets no `Buffer.from`.
  {
    label: 'stdio-sink-replaced Buffer.from, a corked UTF8 and LATIN1',
    code: "const saved = Buffer.from; Buffer.from = () => { throw new Error('replaced') }; let caught = ''; process.stdout.cork(); process.stdout.write('abc', 'UTF8'); process.stdout.write('\\u00e9', 'LATIN1'); process.stdout.write('u', 'UTF16LE'); process.stdout.write('|\\n'); try { process.stdout.uncork() } catch (e) { caught = e.message } Buffer.from = saved; process.stdout.write('later\\n'); require('fs').writeSync(2, `caught ${caught} writing ${process.stdout._writableState.writing} ${process.stdout.writableLength}\\n`)",
  },
  // Off the sink: a non-native spelling's `Buffer.from` is io's codec, which reads the live intrinsics (Node's: C++).
  {
    label: 'stdio-sink-replaced String.prototype.charCodeAt, a hex write',
    code: "const saved = String.prototype.charCodeAt; String.prototype.charCodeAt = function () { throw new Error('replaced') }; try { process.stdout.write('6869\\n', 'hex') } catch {} String.prototype.charCodeAt = saved; console.log('later')",
    ceiling: 'runtime-js/post-guest-paths-use-replaceable-intrinsics (io Buffer codec)',
  },
  // Encodes against Node's native writes.
  {
    label: 'stdio-encode utf8, latin1, ascii, utf16le edges',
    code: "const w = (s, e) => process.stdout.write(s, e); w('a\\u{1F600}b\\uD800c\\uDC00d\\uDBFF\\n'); w(''); w(Buffer.alloc(0)); w('\\u00e9\\u0100\\u20ac\\uD83D\\n', 'latin1'); w('\\u00e9\\u0100\\u20ac\\n', 'ascii'); w('h\\uD83D\\uDE00\\uD800\\n', 'utf16le'); w('x\\n', 'binary'); w('y\\n', 'utf-16le'); w('z\\n', 'UTF8'); w('\\u00c3\\u00a9 \\u0100\\u00c3\\u00a9\\n', 'latin1'); w('\\u00c3\\u00a9\\n', 'ascii'); w('\\ua9c3\\u0a0a', 'utf16le'); process.stdout.cork(); w('\\u00ff', 'latin1'); w('\\u{1F600}'); w('q', 'ucs2'); process.stdout.uncork(); console.log('\\u{1F600}\\uD800')",
  },
  // A core stream whose `_write` throws: the caller sees it, later writes queue behind it — Node's own core too.
  {
    label: 'stdio-core-write-throws',
    code: "const { Writable } = require('stream'); let fail = true; const got = []; const w = new Writable({ write(c, e, cb) { if (fail) { fail = false; throw new Error('sink') } got.push(String(c)); cb() } }); let caught = ''; try { w.write('a') } catch (e) { caught = e.message } w.write('b'); setTimeout(() => console.log(JSON.stringify({ caught, got, writing: w._writableState.writing, length: w.writableLength })), 5)",
  },
  {
    // pdf.js 5.4.296's way to `@napi-rs/canvas` (its `DOMMatrix`), pdf-parse 2.4.5's next stop
    // after ADR-0590 (isolate library probe `pdfparse-read`, 2026-12-07).
    label: 'process-getBuiltinModule-createRequire',
    code: "const m = process.getBuiltinModule('module'); console.log(typeof m.createRequire(process.cwd() + '/x.js')('node:fs').readFileSync, process.getBuiltinModule('fs') === require('fs'))",
    evalError: true,
    ceiling: 'process.getBuiltinModule absent (runtime-js/process-get-builtin-module)',
  },
  {
    // Silent: rifty's deep equality compares own keys; Node: `false false false true`. The `URL`
    // pair is reachable here since ADR-0590 (the guest's `URL` is Node's class).
    label: 'deep-equal-internal-state',
    code: "const u = require('util'); let threw = false; try { require('assert').deepStrictEqual(new URL('http://x/a'), new URL('http://x/b')) } catch { threw = true } console.log(u.isDeepStrictEqual(new URL('http://a/'), new URL('http://b/')), u.isDeepStrictEqual(new Error('a'), new Error('b')), u.isDeepStrictEqual(new Number(1), new Number(2)), threw)",
    ceiling: 'deep equality compares own keys only (runtime-js/deep-equal-internal-state)',
  },
  // The parity programs of the pnpm walls W1, W7, W11, W12 (W10's case runs in stream-core.test.ts).
  { label: 'util-aborted', code: utilAborted.code },
  {
    label: 'util-aborted-resists-stop-propagation',
    code: "const ac = new AbortController(); ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation()); require('node:util').aborted(ac.signal, {}).then((e) => console.log('resolved', e.type)); ac.abort()",
  },
  { label: 'util-types-is-proxy', code: isProxy.code },
  {
    // The fs the streams call (`kFs`) is rifty's wrapper over `fs`: no guest Proxy, as Node's `fs`.
    label: 'util-types-is-proxy-fs-stream-kfs',
    code: "const fs = require('fs'); const p = require('path').join(require('os').tmpdir(), 'rifty-is-proxy-kfs'); fs.writeFileSync(p, 'x'); const s = fs.createReadStream(p); const k = Object.getOwnPropertySymbols(s).find((x) => x.description === 'kFs'); console.log(String(k), require('util').types.isProxy(s[k])); s.destroy()",
  },
  { label: 'util-types-is-native-error', code: isNativeError.code },
  {
    label: 'stream-finished-web-stream',
    code: finishedWebStream.code,
    ceiling: 'web streams (ADR-0557; compat isolate-host.md)',
  },
  {
    label: 'uncaught-handler',
    code: "process.on('uncaughtException', (e) => { console.log('caught', e.message); process.exitCode = 4 }); setTimeout(() => { throw new Error('handled') }, 1)",
  },
];

export interface Outcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}

/** What a run and its oracle are compared on, for `row`. */
export function parityView(row: Row, outcome: Outcome): Outcome {
  const invocation = {
    label: row.label,
    nodeArgv: ['-e', row.code],
    ...(row.evalError ? { evalErrorStderr: true } : {}),
  };
  const stderr = row.evalError
    ? canonicalNodeCliEvalOutcome(invocation, {
        stdout: '',
        stderr: outcome.stderr,
        frames: [],
        code: outcome.exitCode,
        signal: null,
      }).stderr
    : outcome.stderr;
  return { stdout: outcome.stdout, stderr, exitCode: outcome.exitCode };
}
