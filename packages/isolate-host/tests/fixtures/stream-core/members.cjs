// Single shapes earlier units recorded for this one (PR #486 rounds 7–10, PR #462 N4).
const stream = require('node:stream');
const { Readable, Writable, Duplex, Transform, PassThrough, finished, pipeline } = stream;
const EventEmitter = require('node:events');
const e2s = (e) => (e ? `${e.name}|${e.code}|${e.message}` : String(e));
const rows = [];
const row = (n, f) => rows.push([n, f]);
const threw = (f) => {
  try {
    f();
    return 'no throw';
  } catch (e) {
    return e2s(e);
  }
};
row('finished(stream, 5)', () => threw(() => finished(new PassThrough(), 5)));
row('finished(new EventEmitter(), cb)', () => threw(() => finished(new EventEmitter(), () => {})));
row('destroy() without an error: finished', () => {
  const r = new Readable({ read() {} });
  return new Promise((done) => {
    finished(r, (...a) => done(`${a.length} ${e2s(a[0])}`));
    r.destroy();
  });
});
row("'resume' on on('data')'s tick", () => {
  const r = new Readable({ read() {} });
  const log = [];
  r.on('resume', () => log.push('resume'));
  r.on('data', () => {});
  process.nextTick(() => log.push('tick'));
  return new Promise((done) => setTimeout(() => done(log.join()), 5));
});
row('a returned async iterator nobody asked', () => {
  const r = Readable.from(['a', 'b']);
  r[Symbol.asyncIterator]();
  const got = [];
  r.on('data', (c) => got.push(c));
  return new Promise((done) => setTimeout(() => done(`${got.join()} ${r.readableFlowing}`), 5));
});
row('readableEncoding keeps the option', () =>
  ['UTF-8', 'Binary', 'utf16le']
    .flatMap((encoding) =>
      [Readable, Duplex, Transform].map((C) => new C({ encoding }).readableEncoding),
    )
    .join(),
);
row('unshift', async () => {
  const r = Readable.from(['b']);
  r.unshift('a');
  const got = [];
  for await (const c of r) got.push(c);
  return got.join();
});
row('read() emits data', () => {
  const r = new Readable({ read() {} });
  const got = [];
  r.push('x');
  r.on('data', (c) => got.push(String(c)));
  r.pause();
  r.read();
  return got.join();
});
row('asyncDispose', async () => {
  const w = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  await w[Symbol.asyncDispose]();
  return `${w.destroyed} ${w.errored}`;
});
row('legacy chain', () =>
  [
    new Readable() instanceof stream,
    Writable.prototype instanceof stream,
    Object.getPrototypeOf(stream.prototype) === EventEmitter.prototype,
    typeof stream.prototype.pipe,
  ].join(),
);
row('one object', () =>
  [
    require('node:stream/promises') === stream.promises,
    require('node:stream/promises') === stream.promises,
    require('node:stream') === stream,
    stream.Stream === stream,
    Object.keys(stream).join(' '),
  ].join(),
);
row(
  'eval-free stages error',
  () =>
    new Promise((done) =>
      pipeline(
        Readable.from(['a']),
        // biome-ignore lint/correctness/useYield: it throws.
        async function* () {
          throw new Error('stage');
        },
        new Writable({
          write(_c, _e, cb) {
            cb();
          },
        }),
        (e) => done(e2s(e)),
      ),
    ),
);
row('AbortError of events.once and of addAbortSignal', async () => {
  const ac = new AbortController();
  const once = EventEmitter.once(new EventEmitter(), 'x', { signal: ac.signal }).catch((e) => e);
  const r = stream.addAbortSignal(ac.signal, new Readable({ read() {} }));
  const aborted = new Promise((done) => r.on('error', done));
  ac.abort();
  const [a, b] = [await once, await aborted];
  return `${a.name} ${b.name} ${a.constructor === b.constructor} ${a instanceof b.constructor} ${b instanceof a.constructor}`;
});
row('ERR_* classes of events and of the core', () => {
  const caught = (f) => {
    try {
      return f();
    } catch (e) {
      return e;
    }
  };
  const a = caught(() => new EventEmitter().on('x', 5));
  const b = caught(() => new Writable().write(5));
  return `${a.code} ${b.code} ${a.constructor === b.constructor}`;
});
(async () => {
  for (const [n, f] of rows) {
    let v;
    try {
      v = await f();
    } catch (e) {
      v = `threw ${e2s(e)}`;
    }
    console.log(`${n} => ${v}`);
  }
})();
