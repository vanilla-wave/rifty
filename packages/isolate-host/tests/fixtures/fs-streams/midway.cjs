// `node midway.cjs <object> <waiter> [turns]`: an fs stream interrupted midway, a line a cell:
// `<interruption> <moment> <options> => <outcome>`. No clock (`lifecycle.cjs`): a moment is the stream's own.
//
// How the lists were derived: from what Node's code branches on, not from programs.
// - Who waits — every way `eos` (end-of-stream.js) is attached, by its options and by its callers: `finished`
//   with `readable`/`writable`/`error`/`signal`/`cleanup`; `pipeline`'s destroyer and its two pumps — `pipe()`
//   (a Readable source, `end` true and false) and `pumpToNode` (a function or an iterable) — with the object
//   first, last and beside a transform, as a callback and a promise, and a function as the last stage;
//   duplexify's two (`Duplex.from`) and `compose`'s; `pipe`; the async iterator's; `Symbol.asyncDispose`'s;
//   `events.once` beside nothing; and no one at all.
// - What interrupts — every way into destroy.js and past it: `destroy()` with no error, an error, twice with two;
//   `errorOrDestroy` (a failing `_write`, `_writev`, `_read`; a write after the end; a push after EOF); a failing
//   `_construct` (open) and `_destroy` (close, fsync); an error or a close of what is upstream and of what is
//   downstream; the iterator left and thrown into; `AbortSignal`s — the waiter's, the stream's own option,
//   `addAbortSignal` — before and at the moment; a foreign `'error'`/`'close'`; `close()`; `end()` by another.
// - When — every state those branches read: not constructed (kConstructed), constructed, a request in flight
//   (kIsPerformingIO in fs/streams.js), a chunk done (pendingcb, buffered), ended and not finished
//   (kEnding/kEnded), finished or end emitted, close emitted.
// Not here: two fs streams at once, whose requests Node's pool completes in either order (`lifecycle.cjs` has them uninterrupted).
// - Options — kEmitClose and kAutoDestroy, each on and off (willEmitClose, errorOrDestroy).
const fs = require('node:fs');
const stream = require('node:stream');
const sp = require('node:stream/promises');
const { once } = require('node:events');
const {
  addAbortSignal,
  compose,
  Duplex,
  finished,
  PassThrough,
  pipeline,
  Readable,
  Transform,
  Writable,
} = stream;
const [name, waiterName, turnsArg] = process.argv.slice(2);
const turns = Number(turnsArg ?? 0);
/** Something the cell can see happened: a line, a request sent or answered. */
let active = 0;
/** Nothing is left to run: Node's 'beforeExit'; in the guest, which emits none, so many turns with nothing seen. */
const drained = () =>
  new Promise((done) => {
    let seen = active;
    let left = turns;
    const turn = () => {
      left = active === seen ? left - 1 : turns;
      seen = active;
      if (left > 0) setImmediate(turn);
      else done();
    };
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
let L = [];
let dir;
let n = 0;
const say = (v) => {
  active++;
  L.push(v);
};
const E = (code) => Object.assign(new Error(code), { code });
const e2s = (e) => (e ? `${e.code ?? e.name}` : 'ok');
process.on('uncaughtException', (e) => say(`uncaught ${e2s(e)}`));
const FAIL = (call) => ({
  open: fs.open,
  close: fs.close,
  read: fs.read,
  write: fs.write,
  ...(call === 'writev' ? { writev: fs.write } : {}),
  fsync: (_fd, cb) => setImmediate(cb, null),
  // The call that fails, in a turn of its own as an I/O completion is.
  [call]: (...args) => setImmediate(args.at(-1), E('EFAIL'), 0),
});
/** `x[key] = value`, as an expression. */
const put = (x, key, value) => {
  x[key] = value;
  return value;
};
const watch = (label, s, events = ['finish', 'end', 'error', 'close']) => {
  const emit = s.emit;
  s.emit = function (event, ...args) {
    if (events.includes(event))
      say(event === 'error' ? `${label} error ${e2s(args[0])}` : `${label} ${event}`);
    return Reflect.apply(emit, this, [event, ...args]);
  };
  return s.on('error', () => {});
};
const settled = (label, p) =>
  p.then(
    (v) => say(`${label} resolves${v === undefined || typeof v === 'object' ? '' : ` ${v}`}`),
    (e) => say(`${label} rejects ${e2s(e)}`),
  );
const cb = (label) => (e, v) => say(`${label} cb ${e2s(e)}${v === undefined ? '' : ` ${v}`}`);

/** The moments of a stream's life: `at(moment)` is called once when each comes. */
function moments(o, at) {
  const seen = new Set();
  const reach = (m) => {
    if (seen.has(m)) return;
    seen.add(m);
    at(m);
  };
  const wrap = (key, inFlight, done) => {
    const own = o[key];
    if (typeof own !== 'function') return;
    o[key] = function (...args) {
      const last = args.length - 1;
      if (done && typeof args[last] === 'function') {
        const back = args[last];
        args[last] = (...a) => {
          active++;
          back(...a);
          if (!a[0]) reach(done);
        };
      }
      active++;
      const v = Reflect.apply(own, this, args);
      if (inFlight) reach(inFlight);
      return v;
    };
  };
  o.prependOnceListener('open', () => reach('open'));
  wrap('_write', 'inFlight', 'landed');
  wrap('_writev', 'inFlight', 'landed');
  wrap('_read', 'inFlight');
  const push = o.push;
  if (typeof push === 'function')
    o.push = function (c, ...rest) {
      active++;
      const v = Reflect.apply(push, this, [c, ...rest]);
      reach(c === null ? 'ended' : 'landed');
      return v;
    };
  o.once('prefinish', () => reach('ended'));
  o.once('finish', () => reach('finished'));
  o.once('end', () => reach('finished'));
  o.once('close', () => reach('closed'));
  return () => reach('created');
}
const MOMENTS = ['created', 'open', 'inFlight', 'landed', 'ended', 'finished', 'closed'];
const OPTIONS = {
  default: {},
  noEmitClose: { emitClose: false },
  noAutoClose: { autoClose: false },
  neither: { emitClose: false, autoClose: false },
};

/** A source the cell feeds: `one`, then, when the object has landed it, `two` and the end. */
const fed = (x) => {
  const chunks = ['one', 'two'];
  return watch(
    'src',
    new Readable({
      read() {
        const c = chunks.shift();
        if (c === 'two') x.gate.then(() => this.destroyed || this.push(c));
        else this.push(c ?? null);
      },
    }),
  );
};
const upper = () =>
  watch(
    't',
    new Transform({
      transform(c, _e, done) {
        done(null, String(c).toUpperCase());
      },
    }),
  );
const sink = () =>
  watch(
    'sink',
    new Writable({
      write(_c, _e, done) {
        setImmediate(done);
      },
    }),
  );
// What a waiter hands the interruptions: `up`/`down` (the stream beside the object), `t`, `it`.
const gen = (x) =>
  async function* () {
    try {
      yield 'one';
      await x.gate;
      yield 'two';
    } finally {
      say('gen left');
    }
  };
const direct = (o) => {
  o.write('one', (e) => {
    say(`write cb ${e2s(e)}`);
    o.write('two', (e2) => say(`write cb ${e2s(e2)}`));
    o.end((e2) => say(`end cb ${e2s(e2)}`));
  });
};
const WRITE_WAITERS = {
  none: (o) => direct(o),
  finished: (o) => {
    finished(o, cb('f'));
    return direct(o);
  },
  finishedReadableFalse: (o) => {
    finished(o, { readable: false }, cb('f'));
    return direct(o);
  },
  finishedWritableFalse: (o) => {
    finished(o, { writable: false }, cb('f'));
    return direct(o);
  },
  finishedNoError: (o) => {
    finished(o, { error: false }, cb('f'));
    return direct(o);
  },
  finishedSignal: (o, x) => {
    finished(o, { signal: x.signal }, cb('f'));
    return direct(o);
  },
  finishedPromise: (o, x) => {
    settled('f', sp.finished(o, { cleanup: true, signal: x.signal }));
    return direct(o);
  },
  onceFinish: (o) => {
    settled('once', once(o, 'finish'));
    return direct(o);
  },
  pipelineReadable: (o, x) => pipeline(put(x, 'up', fed(x)), o, cb('p')),
  pipelineTransform: (o, x) => pipeline(put(x, 'up', fed(x)), put(x, 't', upper()), o, cb('p')),
  pipelineGenerator: (o, x) => pipeline(gen(x), o, cb('p')),
  pipelineStage: (o, x) =>
    pipeline(
      put(x, 'up', fed(x)),
      async function* (s) {
        for await (const c of s) yield c;
      },
      o,
      cb('p'),
    ),
  pipelineIterable: (o) => pipeline(['one', 'two'], o, cb('p')),
  pipelinePromise: (o, x) =>
    settled('p', sp.pipeline(put(x, 'up', fed(x)), o, { signal: x.signal })),
  pipelinePromiseNoEnd: (o, x) =>
    settled('p', sp.pipeline(put(x, 'up', fed(x)), o, { end: false, signal: x.signal })),
  pipelinePromiseGenerator: (o, x) => settled('p', sp.pipeline(gen(x), o, { signal: x.signal })),
  pipe: (o, x) => put(x, 'up', fed(x)).pipe(o),
  pipeFinished: (o, x) => finished(put(x, 'up', fed(x)).pipe(o), cb('f')),
  duplexFrom: (o, x) => {
    x.up = watch('d', Duplex.from({ readable: Readable.from(['r']), writable: o }));
    finished(x.up, cb('f'));
    x.up.resume();
    direct(x.up);
  },
  compose: (o, x) => {
    x.up = watch('d', compose(put(x, 't', upper()), o));
    finished(x.up, cb('f'));
    direct(x.up);
  },
  onceBesidePipeline: (o, x) => {
    pipeline(put(x, 'up', fed(x)), o, cb('p'));
    settled('once', once(o, 'finish'));
  },
};
const drain = async (it) => {
  let t = '';
  for await (const c of it) t += c;
  return t;
};
const READ_WAITERS = {
  none: (o) => o.on('data', () => {}),
  finished: (o) => {
    finished(o, cb('f'));
    return o.resume();
  },
  finishedReadableFalse: (o) => {
    finished(o, { readable: false }, cb('f'));
    return o.resume();
  },
  finishedWritableFalse: (o) => {
    finished(o, { writable: false }, cb('f'));
    return o.resume();
  },
  finishedNoError: (o) => {
    finished(o, { error: false }, cb('f'));
    return o.resume();
  },
  finishedSignal: (o, x) => {
    finished(o, { signal: x.signal }, cb('f'));
    return o.resume();
  },
  finishedPromise: (o, x) => {
    settled('f', sp.finished(o, { cleanup: true, signal: x.signal }));
    return o.resume();
  },
  onceEnd: (o) => {
    settled('once', once(o, 'end'));
    return o.resume();
  },
  readableLoop: (o) =>
    o.on('readable', () => {
      for (let c = o.read(); c !== null; c = o.read()) say(String(c));
    }),
  pipelineWritable: (o, x) => pipeline(o, put(x, 'down', sink()), cb('p')),
  pipelineTransform: (o, x) => pipeline(o, put(x, 't', upper()), put(x, 'down', sink()), cb('p')),
  pipelineLastTransform: (o, x) => pipeline(o, put(x, 't', upper()), cb('p')).resume(),
  pipelineStage: (o, x) =>
    pipeline(
      o,
      async function* (s) {
        for await (const c of s) yield c;
      },
      put(x, 'down', sink()),
      cb('p'),
    ),
  pipelineLastFunction: (o) => pipeline(o, drain, cb('p')),
  pipelinePromise: (o, x) =>
    settled('p', sp.pipeline(o, put(x, 'down', sink()), { signal: x.signal })),
  pipelinePromiseNoEnd: (o, x) =>
    settled('p', sp.pipeline(o, put(x, 'down', sink()), { end: false, signal: x.signal })),
  pipelinePromiseFunction: (o, x) => settled('p', sp.pipeline(o, drain, { signal: x.signal })),
  pipe: (o, x) => o.pipe(put(x, 'down', sink())),
  pipeFinished: (o, x) => {
    finished(o, cb('f'));
    finished(o.pipe(put(x, 'down', sink())), cb('g'));
  },
  forAwait: (o) => settled('it', drain(o)),
  iterator: (o, x) => {
    x.it = o[Symbol.asyncIterator]();
    settled(
      'next',
      x.it.next().then((r) => {
        x.it.next().then(
          (q) => say(`next ${q.value ?? q.done}`),
          () => {},
        );
        return String(r.value);
      }),
    );
  },
  toArray: (o, x) =>
    settled(
      'a',
      o.toArray({ signal: x.signal }).then((a) => a.join('')),
    ),
  map: (o) =>
    settled(
      'a',
      o
        .map((c) => `(${c})`)
        .toArray()
        .then((a) => a.join('')),
    ),
  duplexFrom: (o, x) => {
    x.down = watch('d', Duplex.from({ readable: o, writable: sink() }));
    finished(x.down, cb('f'));
    x.down.resume().end();
  },
  compose: (o, x) => {
    x.down = watch('d', compose(o, put(x, 't', upper())));
    finished(x.down, cb('f'));
    x.down.resume();
  },
  wrap: (o, x) => {
    x.down = watch('w', new Readable().wrap(o));
    finished(x.down, cb('f'));
    x.down.resume();
  },
};
/** `arm` before the waiter, `act` at the moment; `needs` a part of the cell; `options` of the stream. */
const at = (act, more = {}) => ({ act, ...more });
const COMMON = {
  nothing: at(() => {}, { once: true }),
  destroy: at((o) => o.destroy()),
  destroyError: at((o) => o.destroy(E('EMINE'))),
  destroyTwice: at((o) => o.destroy(E('EFIRST')).destroy(E('ESECOND'))),
  destroyThenError: at((o) => o.destroy().destroy(E('ESECOND'))),
  close: at((o) => o.close(cb('close'))),
  asyncDispose: at((o) => settled('dispose', o[Symbol.asyncDispose]())),
  ownSignal: at((_o, x) => x.own.abort(), { own: true }),
  ownSignalAborted: at(() => {}, { own: true, aborted: true, once: true }),
  addAbortSignal: at((o) => addAbortSignal(AbortSignal.abort(), o)),
  addAbortSignalEarly: at((_o, x) => x.own.abort(), { early: true }),
  waiterSignal: at((_o, x) => x.ac.abort(), { signal: true }),
  waiterSignalAborted: at(() => {}, { signal: true, aborted: true, once: true }),
  foreignError: at((o) => o.emit('error', E('EFOREIGN'))),
  foreignClose: at((o) => o.emit('close')),
  transformError: at((_o, x) => x.t.destroy(E('ET')), { needs: 't' }),
  transformDestroy: at((_o, x) => x.t.destroy(), { needs: 't' }),
  openFails: at(() => {}, { once: true, fails: 'open' }),
  closeFails: at(() => {}, { once: true, fails: 'close' }),
};
const WRITE_INTERRUPTIONS = {
  ...COMMON,
  sourceError: at((_o, x) => x.up.destroy(E('ESRC')), { needs: 'up' }),
  sourceDestroy: at((_o, x) => x.up.destroy(), { needs: 'up' }),
  endByAnother: at((o) => o.end()),
  writeAfterEnd: at((o) => {
    o.end();
    return o.write('late', (e) => say(`late cb ${e2s(e)}`));
  }),
  cork: at((o) => o.cork()),
  writeFails: at(() => {}, { once: true, fails: 'write' }),
  writevFails: at(() => {}, { once: true, fails: 'writev' }),
  fsyncFails: at(() => {}, { once: true, fails: 'fsync', options: { flush: true } }),
  destroyFlush: at((o) => o.destroy(), { options: { flush: true } }),
};
const READ_INTERRUPTIONS = {
  ...COMMON,
  sinkError: at((_o, x) => x.down.destroy(E('ESINK')), { needs: 'down' }),
  sinkDestroy: at((_o, x) => x.down.destroy(), { needs: 'down' }),
  sinkEnd: at((_o, x) => x.down.end?.(), { needs: 'down' }),
  unpipe: at((o) => o.unpipe()),
  pause: at((o) => o.pause()),
  pushAfterEnd: at((o) => {
    o.push(null);
    return o.push('late');
  }),
  iteratorReturn: at((_o, x) => settled('return', x.it.return()), { needs: 'it' }),
  iteratorThrow: at((_o, x) => settled('throw', x.it.throw(E('EIT'))), { needs: 'it' }),
  readFails: at(() => {}, { once: true, fails: 'read' }),
};
const OBJECTS = {
  'fs.WriteStream': [WRITE_WAITERS, WRITE_INTERRUPTIONS],
  'fs.ReadStream': [READ_WAITERS, READ_INTERRUPTIONS],
};
/** A signal only where the waiter takes one. */
const SIGNALLED = /^(?:finishedSignal|finishedPromise|pipelinePromise\w*|toArray)$/;

async function cell(waiter, how, when, options) {
  L = [];
  let gate;
  let open = false;
  const x = {
    gate: new Promise((r) => {
      gate = r;
    }),
    ac: new AbortController(),
    own: new AbortController(),
  };
  if (how.signal) x.signal = x.ac.signal;
  if (how.aborted) (how.signal ? x.ac : x.own).abort();
  if (name === 'fs.ReadStream') fs.writeFileSync(`${dir}/f`, 'abcdefgh');
  const all = {
    highWaterMark: name === 'fs.ReadStream' ? 4 : undefined,
    ...options,
    ...how.options,
    ...(how.own ? { signal: x.own.signal } : {}),
    ...(how.fails ? { fs: FAIL(how.fails) } : {}),
  };
  let o;
  let reached = false;
  try {
    const C = name === 'fs.ReadStream' ? fs.ReadStream : fs.WriteStream;
    o = watch('it', new C(`${dir}/f`, all), ['open', 'ready', 'finish', 'end', 'error', 'close']);
    if (how.early) addAbortSignal(x.own.signal, o);
    const created = moments(o, (m) => {
      if (m === 'landed') {
        open = true;
        gate();
      }
      if (m !== when) return;
      reached = true;
      say(`@${m}`);
      if (how.needs && !x[how.needs]) return;
      try {
        how.act(o, x);
      } catch (e) {
        say(`threw ${e2s(e)}`);
      }
    });
    waiter(o, x);
    created();
  } catch (e) {
    say(`waiter threw ${e2s(e)}`);
  }
  await drained();
  if (!open) {
    gate();
    await drained();
  }
  const file =
    fs.existsSync(`${dir}/f`) && name === 'fs.WriteStream'
      ? ` file=${fs.readFileSync(`${dir}/f`, 'utf8')}`
      : '';
  const state = `destroyed=${o?.destroyed} closed=${o?.closed} errored=${o?.errored ? e2s(o.errored) : 'none'} fd=${typeof o?.fd}`;
  if (typeof o?.fd === 'number')
    try {
      fs.closeSync(o.fd);
    } catch {}
  return `${reached || how.once ? '' : 'not reached '}${L.join()} ${state}${file}`;
}
if (name === 'list')
  console.log(
    JSON.stringify(
      Object.fromEntries(Object.entries(OBJECTS).map(([k, [w]]) => [k, Object.keys(w)])),
    ),
  );
else
  (async () => {
    const [waiters, interruptions] = OBJECTS[name];
    const waiter = waiters[waiterName];
    for (const [i, how] of Object.entries(interruptions)) {
      if (how.signal && !SIGNALLED.test(waiterName)) continue;
      for (const when of how.once ? ['created'] : MOMENTS)
        for (const [option, options] of Object.entries(OPTIONS)) {
          dir = `m${n++}`;
          fs.mkdirSync(dir);
          const v = await cell(waiter, how, when, options);
          // A part the waiter does not have: no cell.
          if (how.needs && !new RegExp(`x\\.${how.needs}\\b|'${how.needs}'`).test(String(waiter)))
            continue;
          console.log(`${i} ${when} ${option} => ${v}`);
        }
    }
  })();
