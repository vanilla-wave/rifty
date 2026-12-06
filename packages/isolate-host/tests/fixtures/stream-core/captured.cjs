const util = require('node:util');
const types = require('node:util/types');
const buffer = require('node:buffer');
const events = require('node:events');
const { Blob: OwnBlob, AbortController: OwnAC } = globalThis;
const out = console.log;
const boom = (n) => () => {
  throw new Error(`replaced ${n}`);
};
const blob = new OwnBlob(['blob']);
util.inspect = () => 'FAKE';
util.format = () => 'FAKE';
util.debuglog = boom('debuglog');
for (const k of ['isPromise', 'isNativeError', 'isUint8Array', 'isAnyArrayBuffer'])
  types[k] = boom(k);
Object.defineProperty(buffer.Buffer, Symbol.species, {
  value: boom('species'),
  configurable: true,
});
for (const k of [
  'Blob',
  'AbortController',
  'AbortSignal',
  'EventTarget',
  'Event',
  'TextEncoder',
  'ReadableStream',
  'WritableStream',
  'CountQueuingStrategy',
  'ByteLengthQueuingStrategy',
])
  Object.defineProperty(globalThis, k, { value: boom(k), configurable: true, writable: true });
for (const k of [
  'once',
  'on',
  'addAbortListener',
  'getEventListeners',
  'setMaxListeners',
  'captureRejectionSymbol',
  'defaultMaxListeners',
])
  try {
    Object.defineProperty(events, k, { value: boom(k), configurable: true, writable: true });
  } catch {}
const stream = require('node:stream');
const { Readable, Writable, PassThrough, Duplex, pipeline, finished, addAbortSignal } = stream;
const e2s = (e) => `${e.name}|${e.code}|${e.message}`;
const rows = [];
const row = (n, f) => rows.push([n, f]);
row('ERR text', () => {
  try {
    new Readable({ highWaterMark: 'x' });
  } catch (e) {
    return e2s(e);
  }
});
row('map', () =>
  Readable.from([1])
    .map((x) => x + 1)
    .toArray(),
);
row('pipeline with a generator', async () => {
  const o = [];
  await require('node:stream/promises').pipeline(
    Readable.from(['a']),
    async function* (s, { signal }) {
      for await (const c of s) yield `${c}${signal.aborted}`;
    },
    async (s) => {
      for await (const c of s) o.push(c);
    },
  );
  return o.join();
});
row('Duplex.from(Blob)', async () => {
  const o = [];
  for await (const c of Duplex.from(blob)) o.push(String(c));
  return o.join();
});
row(
  'addAbortSignal',
  () =>
    new Promise((r) => {
      const ac = new OwnAC();
      const s = addAbortSignal(ac.signal, new Readable({ read() {} }));
      s.on('error', (e) => r(e2s(e)));
      ac.abort();
    }),
);
row('bytes', async () => {
  const p = new PassThrough();
  p.end(new Uint8Array([104, 105]));
  const o = [];
  for await (const c of p) o.push(c.constructor.name + c);
  return o.join();
});
row(
  'finished',
  () =>
    new Promise((r) => {
      const p = new PassThrough();
      finished(p, (e) => r(e ? e2s(e) : 'ok'));
      p.resume();
      p.end('x');
    }),
);
row('write(null)', () => {
  try {
    new Writable({ write() {} }).write(null);
  } catch (e) {
    return e2s(e);
  }
});
row('identity', () =>
  [
    require('node:stream/promises') === stream.promises,
    require('node:stream') === stream,
    stream.Stream === stream,
    stream.Readable.prototype instanceof stream,
    require('node:stream/promises').pipeline === stream.pipeline,
  ].join(),
);
(async () => {
  for (const [n, f] of rows) {
    let v;
    try {
      v = await f();
    } catch (e) {
      v = `threw ${e2s(e)}`;
    }
    out(`${n} => ${v}`);
  }
})();
