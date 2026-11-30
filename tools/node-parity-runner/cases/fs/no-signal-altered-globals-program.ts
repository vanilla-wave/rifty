/**
 * «A call without a `signal` is main's», under globals a program altered: an `Object.prototype`
 * property named like a field of rifty's internal records and `Buffer.from`, for the whole operation;
 * other built-ins, replaced during the call. Each operation is checked for its value, a write for the
 * file it left. Node v24.16.0: every row `ok`. `Buffer.alloc` is restored at the call: Node's and
 * rifty's `promises.readFile` with an encoding call it live later (`StringDecoder`; main did not).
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
fs.writeFileSync('d/x', '');
const define = Object.defineProperty;
const describe = Object.getOwnPropertyDescriptor;
const cb = (call) => () => new Promise((resolve) => {
  try { call((e, v) => resolve(e ? { failed: 'ERR ' + e.message } : { value: v })); } catch (e) { resolve({ failed: 'THROW ' + e.message }); }
});
const p = (call) => () => {
  try { return call().then((value) => ({ value }), (e) => ({ failed: 'ERR ' + e.message })); } catch (e) { return { failed: 'THROW ' + e.message }; }
};
// Each operation with what it must give: its value, and for a write the file afterwards.
const text = (v) => (v === 'abc' ? 'ok' : 'value ' + typeof v + ' ' + String(v));
const buffer = (v) => (Buffer.isBuffer(v) && v.toString() === 'abc' ? 'ok' : 'value ' + typeof v + ' ' + String(v));
const nothing = (v) => (v === undefined ? 'ok' : 'value ' + String(v));
const names = (v) => (Array.isArray(v) && v.join() === 'x' ? 'ok' : 'value ' + String(v));
const stats = (v) => (v && v.size === 3 && v.isFile() ? 'ok' : 'value ' + String(v));
const file = (content) => (v) => {
  const w = fs.readFileSync('w.txt', 'utf8');
  return v !== undefined ? 'value ' + String(v) : w === content ? 'ok' : 'file ' + JSON.stringify(w);
};
const ops = {
  'readFile utf8': [cb((f) => fs.readFile('a.txt', 'utf8', f)), text],
  'readFile latin1': [cb((f) => fs.readFile('a.txt', { encoding: 'latin1' }, f)), text],
  'readFile': [cb((f) => fs.readFile('a.txt', f)), buffer],
  'writeFile': [cb((f) => fs.writeFile('w.txt', bytes, f)), file('abc')],
  'appendFile': [cb((f) => fs.appendFile('w.txt', bytes, f)), file('oldabc')],
  'readdir': [cb((f) => fs.readdir('d', f)), names],
  'stat': [cb((f) => fs.stat('a.txt', f)), stats],
  'access': [cb((f) => fs.access('a.txt', f)), nothing],
  'promises.readFile utf8': [p(() => fs.promises.readFile('a.txt', 'utf8')), text],
  'promises.readFile': [p(() => fs.promises.readFile('a.txt')), buffer],
  'promises.writeFile': [p(() => fs.promises.writeFile('w.txt', bytes)), file('abc')],
  'promises.appendFile': [p(() => fs.promises.appendFile('w.txt', bytes)), file('oldabc')],
  'promises.readdir': [p(() => fs.promises.readdir('d')), names],
  'promises.stat': [p(() => fs.promises.stat('a.txt')), stats],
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
      const [call, check] = ops[op];
      fs.writeFileSync('a.txt', 'abc');
      fs.writeFileSync('w.txt', 'old');
      const before = describe(object, key);
      const restore = () => (before ? define(object, key, before) : delete object[key]);
      define(object, key, { value, configurable: true, writable: true });
      let result;
      try {
        const pending = call();
        if (!whole) restore();
        result = await pending;
      } finally {
        restore();
      }
      const shown = result.failed || check(result.value);
      if (shown !== 'ok') out.push(op + ' ' + shown);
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
