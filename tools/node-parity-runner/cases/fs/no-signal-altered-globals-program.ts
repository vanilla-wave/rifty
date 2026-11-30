/**
 * «A call without a `signal` is main's», under globals a program altered: an `Object.prototype`
 * property named like a field of rifty's internal records, for the whole operation; `Buffer.from`,
 * a replaced iterator/`Set`/`Array`/`Promise` method, during the call. Node v24.16.0: every row `ok`.
 * Not here: `Object.prototype.signal` (`options` is read through the prototype, as Node's own
 * `getOptions`), and `stat` under `Array.prototype[Symbol.iterator]` and any
 * call under `Function.prototype.call` (the isolate's `Promise.prototype.then`), main's gaps (backlog
 * runtime-js/post-guest-paths-use-replaceable-intrinsics).
 */
import type { ParityCase } from '../../src/types.ts';

export const noSignalAlteredGlobals: ParityCase = {
  code: `const fs = require('node:fs');
const { Buffer } = require('node:buffer');
const bytes = Buffer.from('abc');
fs.mkdirSync('d');
const define = Object.defineProperty;
const describe = Object.getOwnPropertyDescriptor;
const show = (v) => (typeof v === 'string' ? v : v && v.length === 3 ? String(v) : 'ok');
const cb = (call) => () => new Promise((resolve) => {
  try { call((e, v) => resolve(e ? 'ERR ' + e.message : show(v))); } catch (e) { resolve('THROW ' + e.message); }
});
const p = (call) => () => {
  try { return call().then(show, (e) => 'ERR ' + e.message); } catch (e) { return 'THROW ' + e.message; }
};
const ops = {
  'readFile utf8': cb((f) => fs.readFile('a.txt', 'utf8', f)),
  'readFile latin1': cb((f) => fs.readFile('a.txt', { encoding: 'latin1' }, f)),
  'readFile': cb((f) => fs.readFile('a.txt', f)),
  'writeFile': cb((f) => fs.writeFile('w.txt', bytes, f)),
  'appendFile': cb((f) => fs.appendFile('w.txt', bytes, f)),
  'readdir': cb((f) => fs.readdir('d', f)),
  'stat': cb((f) => fs.stat('a.txt', f)),
  'access': cb((f) => fs.access('a.txt', f)),
  'promises.readFile utf8': p(() => fs.promises.readFile('a.txt', 'utf8')),
  'promises.readFile': p(() => fs.promises.readFile('a.txt')),
  'promises.writeFile': p(() => fs.promises.writeFile('w.txt', bytes)),
  'promises.appendFile': p(() => fs.promises.appendFile('w.txt', bytes)),
  'promises.readdir': p(() => fs.promises.readdir('d')),
  'promises.stat': p(() => fs.promises.stat('a.txt')),
};
const proto = (key) => ({ object: Object.prototype, key, value: new Error('inherited ' + String(key)), whole: true });
const method = (object, key, whole) => ({ object, key, value() { throw new Error('replaced ' + String(key)); }, whole });
const altered = {};
for (const key of ['open', 'read', 'error', 'kind', 'value', 'bytes', 'before', 'after', 'completion', 'fd', 'aborted'])
  altered['Object.prototype.' + key] = proto(key);
altered['Buffer.from'] = method(Buffer, 'from', true);
altered['Buffer.alloc'] = method(Buffer, 'alloc', false);
altered['Array iterator'] = method(Array.prototype, Symbol.iterator, false);
altered['Array.map'] = method(Array.prototype, 'map', false);
altered['Set.add'] = method(Set.prototype, 'add', false);
altered['Set.delete'] = method(Set.prototype, 'delete', false);
altered['Promise.reject'] = method(Promise, 'reject', false);
altered['Math.max'] = method(Math, 'max', false);
altered['Math.ceil'] = method(Math, 'ceil', false);
altered['Function.apply'] = method(Function.prototype, 'apply', false);
const noStat = ['Array iterator'];
(async () => {
  for (const name of Object.keys(altered)) {
    const { object, key, value, whole } = altered[name];
    const out = [];
    for (const op of Object.keys(ops)) {
      if (noStat.includes(name) && op.endsWith('stat')) continue;
      fs.writeFileSync('a.txt', 'abc');
      const before = describe(object, key);
      const restore = () => (before ? define(object, key, before) : delete object[key]);
      define(object, key, { value, configurable: true, writable: true });
      let result;
      try {
        const pending = ops[op]();
        if (!whole) restore();
        result = await pending;
      } finally {
        restore();
      }
      if (result !== 'ok' && result !== 'abc') out.push(op + ' ' + result);
    }
    console.log(name + ': ' + (out.join(', ') || 'ok'));
  }
})();
`,
};

/** Node v24.16.0's output: every call as without the replacement. */
export const noSignalAlteredGlobalsNode = [
  ...['open', 'read', 'error', 'kind', 'value', 'bytes'].map((k) => `Object.prototype.${k}`),
  ...['before', 'after', 'completion', 'fd', 'aborted'].map((k) => `Object.prototype.${k}`),
  ...['Buffer.from', 'Buffer.alloc', 'Array iterator', 'Array.map', 'Set.add', 'Set.delete'],
  ...['Promise.reject', 'Math.max', 'Math.ceil', 'Function.apply'],
]
  .map((name) => `${name}: ok\n`)
  .join('');
