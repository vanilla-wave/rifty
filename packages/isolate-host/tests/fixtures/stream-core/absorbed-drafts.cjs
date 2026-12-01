// The repro of each backlog draft the core absorbs (goal map §Absorption), one row per draft by its
// name; `stream-destroy-construct-hooks`' matrix is `m1-hooks-matrix`.
const EventEmitter = require('node:events');
const readline = require('node:readline');
const stream = require('node:stream');
const { Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished, addAbortSignal } =
  stream;
const e2s = (e) => (e ? `${e.name}|${e.code}|${e.message}` : String(e));
const wait = (ms, f) => new Promise((done) => setTimeout(() => done(f()), ms));
const sink = (o = {}) => new Writable({ write: (_c, _e, cb) => cb(), ...o });
const rows = [];
const row = (n, f) => rows.push([n, f]);

row('stream-destroy-construct-hooks', () => {
  const L = [];
  const w = new Writable({
    write: (_c, _e, cb) => cb(),
    final() {
      throw new Error('boom');
    },
  });
  w.on('error', () => {});
  w.end('x', (e) => L.push(`end1 ${e.message}`));
  L.push(`sync destroyed=${w.destroyed} errored=${w.errored}`);
  w.end((e) => L.push(`end2 ${e.code}`));
  w.write('y', (e) => L.push(`wcb ${e.code}`));
  return wait(5, () => L.join(' | '));
});
row('stream-hook-multiple-callback', async () => {
  const out = [];
  const twice = (make, go) => {
    const L = [];
    const s = make();
    for (const ev of ['prefinish', 'finish', 'close']) s.on(ev, () => L.push(ev));
    s.on('error', (e) => L.push(`error ${e.code ?? e.message}`));
    s.on('data', (d) => L.push(`d${d}`));
    go(s);
    return wait(5, () => out.push(L.join()));
  };
  const two = (cb) => {
    cb();
    cb();
  };
  await twice(
    () => new Writable({ write: (_c, _e, cb) => two(cb) }),
    (s) => s.write('x'),
  );
  await twice(
    () => sink({ final: two }),
    (s) => s.end('x'),
  );
  await twice(
    () => new Duplex({ read() {}, write: (_c, _e, cb) => two(cb) }),
    (s) => s.write('x'),
  );
  await twice(
    () =>
      new Transform({
        transform(c, _e, cb) {
          cb(null, c);
          cb(null, c);
        },
      }),
    (s) => s.write('x'),
  );
  await twice(
    () => new Transform({ transform: (_c, _e, cb) => cb(), flush: two }),
    (s) => s.end('x'),
  );
  await twice(
    () =>
      sink({
        final(cb) {
          cb();
          throw new Error('late');
        },
      }),
    (s) => s.end('x'),
  );
  return out.join(' ; ');
});
row('duplex-end-finish-close-order', async () => {
  const L = [];
  const t = new Transform({
    transform(c, _e, cb) {
      L.push('T');
      cb(null, c);
    },
    flush(cb) {
      L.push('F');
      cb();
    },
  });
  for (const ev of ['prefinish', 'finish', 'end', 'close']) t.on(ev, () => L.push(ev));
  t.on('data', () => L.push('data'));
  t.end('x');
  const M = [];
  const d = new Duplex({
    read() {
      this.push('r');
      this.push(null);
    },
    write: (_c, _e, cb) => cb(),
  });
  for (const ev of ['finish', 'end', 'close']) d.on(ev, () => M.push(ev));
  d.on('data', () => M.push('data'));
  d.end('x');
  return wait(10, () => `${L.join()} ; ${M.join()}`);
});
row('readable-flowing-property', async () => {
  const r = new Readable({ read() {} });
  EventEmitter.prototype.on.call(r, 'data', () => {});
  r.push('y');
  const a = await wait(5, () => `${r.readableFlowing} ${'readableFlowing' in r}`);
  r.on('data', () => {});
  const b = r.readableFlowing;
  r.pause();
  return `${a} ${b} ${r.isPaused()} ${r.resume().isPaused()}`;
});
row('writable-sync-dispatch-state', () => {
  const out = [];
  for (const writev of [false, true]) {
    const w = new Writable({
      highWaterMark: 2,
      write: (_c, _e, cb) => setImmediate(cb),
      ...(writev ? { writev: (_c, cb) => setImmediate(cb) } : {}),
    });
    for (const c of ['a', 'b', 'c']) out.push(w.write(c), w.writableNeedDrain);
    w.cork();
    out.push(w.write('d'), w.writableNeedDrain);
    w.uncork();
    w.on('drain', () => out.push('drain', w.writableNeedDrain));
  }
  return wait(15, () => out.join());
});
row('stream-classes-skip-legacy-stream', () =>
  [
    Object.getPrototypeOf(Readable.prototype) === stream.Stream.prototype,
    Object.getPrototypeOf(Readable) === stream.Stream,
    new Readable() instanceof stream.Stream,
    new PassThrough() instanceof stream,
    Object.getPrototypeOf(stream.Stream.prototype) === EventEmitter.prototype,
    stream === stream.Stream,
    Object.getPrototypeOf(Writable.prototype) === stream.Stream.prototype,
  ].join(),
);
row('transform-readable-backpressure', () => {
  const t = new Transform({
    highWaterMark: 2,
    objectMode: true,
    transform: (c, _e, cb) => cb(null, c),
  });
  const rets = [];
  for (let i = 0; i < 8; i++) rets.push(t.write(i));
  return wait(10, () => `${rets.join()} ${t.readableLength} ${t.writableLength}`);
});
row('duplex-writable-surface-gaps', () => {
  const d = new Duplex({ read() {}, write: (_c, _e, cb) => cb() });
  const t = new Transform({
    writableObjectMode: true,
    transform: (c, _e, cb) => cb(null, String(c)),
  });
  d.cork();
  return [
    ...['cork', 'uncork', 'setDefaultEncoding'].map((k) => typeof d[k]),
    d.writableCorked,
    t.writableObjectMode,
    t.writableHighWaterMark,
    new PassThrough({ readableObjectMode: true }).readableObjectMode,
  ].join();
});
row('stream-pipeline-finished-callback-args', async () => {
  const kinds = (a) => `${a.length} ${a.map((x) => e2s(x))}`;
  const ok = await new Promise((done) =>
    pipeline(Readable.from(['a']), sink({ objectMode: true }), (...a) => done(kinds(a))),
  );
  const fin = await new Promise((done) =>
    finished(Readable.from(['b']).resume(), (...a) => done(kinds(a))),
  );
  const bad = await new Promise((done) =>
    pipeline(
      new Readable({
        read() {
          this.destroy(new Error('src'));
        },
      }),
      sink(),
      (...a) => done(kinds(a)),
    ),
  );
  return `${ok} | ${fin} | ${bad}`;
});
row('pipe-unpipe-destination-events', () => {
  const L = [];
  const r = new Readable({ read() {} });
  const w = sink();
  for (const ev of ['pipe', 'unpipe']) w.on(ev, (src) => L.push(`${ev}:${src === r}`));
  r.pipe(w);
  r.unpipe(w);
  r.pipe(w, { end: false });
  r.push(null);
  return wait(5, () => L.join());
});
row('readable-flow-new-listener-hook', async () => {
  const L = [];
  const r = new Readable({ read() {} });
  L.push(r.listenerCount('newListener'), new Duplex().listenerCount('newListener'));
  r.removeAllListeners();
  r.on('data', (c) => L.push(`data ${c}`));
  r.push('x');
  const p = new Readable({ read() {} });
  p.prependListener('data', (c) => L.push(`prepend ${c}`));
  p.push('y');
  await wait(5, () => L.push(r.readableFlowing, p.readableFlowing));
  L.push(
    Object.hasOwn(Readable.prototype, 'on'),
    Readable.prototype.on !== EventEmitter.prototype.on,
  );
  return L.join();
});
row('readable-from-iterator-lifecycle', async () => {
  const out = [];
  const make = (L) => ({
    [Symbol.asyncIterator]() {
      L.push('iterator');
      let n = 0;
      return {
        async next() {
          L.push('next');
          return { done: n === 3, value: n++ };
        },
        async return(v) {
          L.push('return');
          return { done: true, value: v };
        },
        async throw(e) {
          L.push(`throw ${e.message}`);
          return { done: true };
        },
      };
    },
  });
  let L = [];
  let r = Readable.from(make(L));
  await wait(2, () => L.push('cold'));
  for await (const c of r) if (c === 1) break;
  await wait(2, () => out.push(L.join()));
  L = [];
  r = Readable.from(make(L));
  r.on('error', (e) => L.push(`error ${e.message}`));
  r.on('close', () => L.push('close'));
  r.once('data', () => r.destroy(new Error('d')));
  await wait(5, () => out.push(L.join()));
  const got = [];
  for await (const c of Readable.from([Promise.resolve(1), 2])) got.push(c);
  out.push(got.join());
  out.push(
    await new Promise((done) =>
      Readable.from([null])
        .on('error', (e) => done(e2s(e)))
        .resume(),
    ),
  );
  return out.join(' ; ');
});
row('readable-pipe-ended-source', () => {
  const src = Readable.from(['a']);
  const w = sink({ objectMode: true });
  src.on('end', () => src.pipe(w));
  src.resume();
  return wait(20, () => `${w.writableEnded} ${src.listenerCount('end')}`);
});
row(
  'readable-read-option-non-function',
  () =>
    new Promise((done) => {
      const r = new Readable({ read: 5 });
      r.on('error', (e) => done(e2s(e)));
      r.on('data', () => {});
    }),
);
row('readable-set-encoding-string-decoder-residue', async () => {
  const out = [];
  for (const [enc, ...chunks] of [
    ['base64', [0x61], [0x62, 0x63, 0x64]],
    ['utf16le', [0x00, 0xd8, 0x41, 0x00]],
    ['utf8', [0x41, 0xe2, 0x82]],
    ['utf16le', [0x41, 0x00, 0x3d, 0xd8]],
    ['utf8', [0x41, 0xde]],
  ]) {
    const r = new Readable({ read() {} });
    const got = [];
    r.setEncoding(enc);
    r.on('data', (c) =>
      got.push(enc === 'base64' ? c : [...c].map((x) => x.codePointAt(0).toString(16)).join(' ')),
    );
    for (const c of chunks) r.push(Buffer.from(c));
    r.push(null);
    await wait(3, () => out.push(got.join()));
  }
  const o = Readable.from([Buffer.from('ab'), Buffer.from('c')]);
  o.setEncoding('utf8');
  for await (const c of o) out.push(`${typeof c} ${c}`);
  return out.join(' ; ');
});
row('readable-sized-read-hwm-growth', async () => {
  const out = [];
  for (const objectMode of [false, true])
    for (const n of [0, 1, 3, 17, 2 ** 30, 2 ** 30 + 1]) {
      const asked = [];
      const r = new Readable({
        objectMode,
        highWaterMark: 0,
        read(size) {
          asked.push(size);
        },
      });
      try {
        r.read(n);
      } catch (e) {
        asked.push(e.code);
      }
      await wait(1, () => out.push(`${n}:${r.readableHighWaterMark}:${asked}`));
    }
  return out.join(' ');
});
row('stream-byte-chunk-kinds', async () => {
  const out = [];
  const raw = new Uint8Array([1, 2, 3, 4]);
  const kinds = [
    Buffer.from(raw),
    raw.subarray(1, 3),
    new DataView(raw.buffer, 1, 2),
    new Uint16Array(raw.buffer),
    new Float32Array(1),
    new ArrayBuffer(2),
    {},
    5,
    5n,
    Symbol('s'),
    () => {},
    true,
    undefined,
    null,
  ];
  for (const chunk of kinds) {
    const label = Object.prototype.toString.call(chunk).slice(8, -1);
    const got = [];
    const w = new Writable({
      write(c, _e, cb) {
        got.push(`${c.constructor.name}${c.length}${c.buffer === raw.buffer}`);
        cb();
      },
    });
    w.on('error', (e) => got.push(e.code));
    try {
      w.write(chunk);
    } catch (e) {
      got.push(`threw ${e.code}`);
    }
    const r = new Readable({ read() {} });
    r.on('error', (e) => got.push(`r ${e.code}`));
    r.on('data', (c) => got.push(`r ${c.constructor.name}${c.length}`));
    try {
      r.push(chunk);
    } catch (e) {
      got.push(`r threw ${e.code}`);
    }
    await wait(1, () => out.push(`${label}:${got}`));
  }
  return out.join(' ; ');
});
row('stream-internal-listener-registration', async () => {
  const logged = (C, options, L) => {
    const wrap = (m, name) =>
      function (ev, ...a) {
        L.push(`${name}:${String(ev)}`);
        return C.prototype[m].call(this, ev, ...a);
      };
    const S = class extends C {};
    for (const [m, name] of [
      ['on', 'on'],
      ['once', 'once'],
      ['prependListener', 'prepend'],
    ])
      Object.defineProperty(S.prototype, m, { value: wrap(m, name), configurable: true });
    return new S(options);
  };
  const A = [];
  const B = [];
  logged(Readable, { read() {} }, A).pipe(logged(Writable, { write() {} }, B));
  const C = [];
  const D = [];
  pipeline(logged(Readable, { read() {} }, C), logged(Writable, { write() {} }, D), () => {});
  return [A, B, C, D].map((l) => l.join()).join(' ; ');
});
row('stream-internal-listener-registration: readline', () => {
  const L = [];
  class In extends PassThrough {
    on(ev, f) {
      L.push(String(ev));
      return super.on(ev, f);
    }
  }
  readline.createInterface({ input: new In(), terminal: false }).close();
  return L.filter((ev) => ev === 'data' || ev === 'end').join();
});
row('duplex-from-source-ownership', async () => {
  const L = [];
  const source = (function* () {
    for (let i = 0; i < 4; i++) {
      L.push(`next${i}`);
      yield i;
    }
  })();
  const d = Duplex.from(source);
  await wait(2, () => L.push('cold', d.readableHighWaterMark, d.readableObjectMode, d.writable));
  for await (const c of d) if (c === 1) break;
  const s = Duplex.from('text');
  L.push(s.readableHighWaterMark, d.listenerCount('data'));
  return wait(2, () => L.join());
});
row('add-abort-signal-reason-identity', async () => {
  const out = [];
  const reason = { why: 1 };
  for (const early of [true, false]) {
    const ac = new AbortController();
    if (early) ac.abort(reason);
    const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
    r.on('error', (e) => out.push(e.code, e.cause === reason));
    r.on('close', () => out.push('close'));
    if (!early) ac.abort(reason);
    await wait(2, () => {});
  }
  const ac = new AbortController();
  const done = addAbortSignal(ac.signal, Readable.from(['x']));
  done.on('error', () => out.push('late error'));
  for await (const _ of done);
  ac.abort();
  return wait(2, () => out.join());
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
