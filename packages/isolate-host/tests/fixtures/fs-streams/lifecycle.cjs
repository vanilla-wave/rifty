// `node lifecycle.cjs <object> <op>`: one operation over one fs stream in every state of its life, a line
// a state: `<state> => <outcome>`. No clock decides a cell: an operation that never settles is the loop
// drained under it ('beforeExit'), and so is a state's end. What has landed is what the stream itself has
// counted (`bytesWritten`, raised by a write's completion), read beside the file: Node's thread pool may be
// ahead of it, never behind.
const fs = require('node:fs');
const stream = require('node:stream');
const sp = require('node:stream/promises');
const { compose, Duplex, Readable, Writable, PassThrough, finished, pipeline, addAbortSignal } =
  stream;
const [name, opName] = process.argv.slice(2);

let L = [];
let dir;
const e2s = (e) =>
  e
    ? `${e.code ?? (e.feature ? `${e.name} ${e.feature}` : e.name)}${e.syscall ? `/${e.syscall}` : ''}`
    : 'none';
process.on('uncaughtException', (e) => L.push(`uncaught ${e2s(e)}`));
/**
 * Resolves when nothing is left to run: Node's 'beforeExit'. The guest emits none
 * (`runtime-js/process-before-exit-event`): so many turns of its loop there (third argument), each fs
 * request being two of them.
 */
const turns = Number(process.argv[4] ?? 0);
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done('drained'));
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done, 'drained'));
  });
const orDrained = (p) => Promise.race([p, drained()]);
const ev = (o, n) => orDrained(new Promise((done) => o.once(n, done)));
const P = (f = 'f') => `${dir}/${f}`;
const ignore = (o) => o.on('error', () => {});
const EVENTS = ['open', 'ready', 'finish', 'end', 'error', 'close'];
const watched = new WeakSet();
/** The object's own events, by name, in order. */
const watch = (o) => {
  if (watched.has(o)) return o;
  watched.add(o);
  const emit = o.emit;
  o.emit = function (event, ...args) {
    if (EVENTS.includes(event)) L.push(event === 'error' ? `error ${e2s(args[0])}` : event);
    return Reflect.apply(emit, this, [event, ...args]);
  };
  return o;
};
const FAIL = () => Object.assign(new Error('EFAIL'), { code: 'EFAIL' });
const failing = (call) => ({
  open: fs.open,
  close: fs.close,
  read: fs.read,
  write: fs.write,
  [call]: (...args) => setImmediate(args.at(-1), FAIL(), 0),
});
const row = (i) => `row ${i}\n`.padEnd(100, 'x');
const w = (o, p = P()) => watch(ignore(fs.createWriteStream(p, o)));
const fill = (o) =>
  orDrained(
    (async () => {
      for (let i = 0; i < 1000; i++)
        if (!o.write(row(i))) await new Promise((done) => o.once('drain', done));
    })(),
  );
const WRITE = {
  fresh: () => w(),
  opened: async (o = w()) => {
    await ev(o, 'open');
    return o;
  },
  written: (o = w()) => {
    o.write('hello');
    return o;
  },
  writtenOpen: async (o = w()) => {
    await ev(o, 'open');
    o.write('hello');
    return o;
  },
  writtenTwice: async (o = w()) => {
    await ev(o, 'open');
    o.write('hello');
    o.write('two');
    return o;
  },
  corked: (o = w()) => {
    o.cork();
    o.write('hello');
    o.write('two');
    return o;
  },
  drained: async (o = w()) => {
    await fill(o);
    return o;
  },
  overHighWaterMark: (o = w({ highWaterMark: 2 })) => {
    o.write('hello');
    return o;
  },
  ended: (o = w()) => {
    o.write('hello');
    o.end();
    return o;
  },
  endedOpen: async (o = w()) => {
    await ev(o, 'open');
    o.write('hello');
    o.end();
    return o;
  },
  endedDrained: async (o = w()) => {
    await fill(o);
    o.end();
    return o;
  },
  endedEmpty: (o = w()) => {
    o.end();
    return o;
  },
  endedPiped: async (o = w()) => {
    const r = Readable.from(['a', 'b']);
    r.pipe(o);
    await sp.finished(r);
    return o;
  },
  endedNoClose: (o = w({ emitClose: false })) => {
    o.end('hello');
    return o;
  },
  finishedNoClose: async (o = w({ emitClose: false })) => {
    o.end('hello');
    await ev(o, 'finish');
    return o;
  },
  finished: async (o = w()) => {
    o.end('hello');
    await ev(o, 'finish');
    return o;
  },
  closed: async (o = w()) => {
    o.end('hello');
    await ev(o, 'close');
    return o;
  },
  closeCalled: (o = w()) => {
    o.write('hello');
    o.close();
    return o;
  },
  flushed: (o = w({ flush: true })) => {
    o.write('hello');
    return o;
  },
  noAutoClose: (o = w({ autoClose: false })) => {
    o.write('hello');
    return o;
  },
  noAutoCloseFinished: async (o = w({ autoClose: false })) => {
    o.end('hello');
    await ev(o, 'finish');
    return o;
  },
  byFd: () => w({ fd: fs.openSync(P(), 'w') }),
  appending: () => {
    fs.writeFileSync(P(), 'old');
    return w({ flags: 'a' });
  },
  fromStart: () => {
    fs.writeFileSync(P(), 'oldoldold');
    return w({ flags: 'r+', start: 3 });
  },
  openFailNew: () => w({}, P('no/such')),
  openFailEnded: (o = w({}, P('no/such'))) => {
    o.end('x');
    return o;
  },
  openFail: async (o = w({}, P('no/such'))) => {
    await ev(o, 'error');
    return o;
  },
  openFailClosed: async (o = w({}, P('no/such'))) => {
    await ev(o, 'close');
    return o;
  },
  writeFailNew: (o = w({ fs: failing('write') })) => {
    o.write('hello');
    return o;
  },
  writeFailEnded: (o = w({ fs: failing('write') })) => {
    o.end('hello');
    return o;
  },
  writeFail: async (o = w({ fs: failing('write') })) => {
    o.write('hello');
    await ev(o, 'error');
    return o;
  },
  writeFailClosed: async (o = w({ fs: failing('write') })) => {
    o.write('hello');
    await ev(o, 'close');
    return o;
  },
  closeFail: (o = w({ fs: failing('close') })) => {
    o.write('hello');
    return o;
  },
  destroyed: (o = w()) => {
    o.destroy();
    return o;
  },
  destroyedWritten: (o = w()) => {
    o.write('hello');
    o.destroy();
    return o;
  },
  destroyedOpen: async (o = w()) => {
    await ev(o, 'open');
    o.destroy();
    return o;
  },
  destroyedInFlight: async (o = w()) => {
    await ev(o, 'open');
    o.write('hello');
    o.destroy();
    return o;
  },
  destroyedError: (o = w()) => {
    o.write('hello');
    o.destroy(FAIL());
    return o;
  },
  destroyedClosed: async (o = w()) => {
    await ev(o, 'open');
    o.destroy();
    await ev(o, 'close');
    return o;
  },
  endedDestroyed: (o = w()) => {
    o.end('hello');
    o.destroy();
    return o;
  },
  writeAfterEnd: (o = w()) => {
    o.end('hello');
    o.write('y');
    return o;
  },
  writeAfterEndClosed: async (o = w()) => {
    o.end('hello');
    o.write('y');
    await ev(o, 'close');
    return o;
  },
  aborted: () => {
    const ac = new AbortController();
    const o = w({ signal: ac.signal });
    o.write('hello');
    ac.abort();
    return o;
  },
};
const TEXT = 'abcdefghij';
const r = (o, text = TEXT, p = P()) => {
  if (text !== null) fs.writeFileSync(P(), text);
  return watch(ignore(fs.createReadStream(p, { highWaterMark: 4, ...o })));
};
const chunk = (o) => ev(o, 'data');
const READ = {
  fresh: () => r(),
  opened: async (o = r()) => {
    await ev(o, 'open');
    return o;
  },
  listening: (o = r()) => {
    o.on('data', () => {});
    return o;
  },
  reading: async (o = r()) => {
    await chunk(o);
    return o;
  },
  paused: async (o = r()) => {
    await chunk(o);
    o.pause();
    return o;
  },
  resumed: async (o = r()) => {
    await chunk(o);
    o.pause();
    o.resume();
    return o;
  },
  readableOnce: async (o = r()) => {
    await ev(o, 'readable');
    o.read();
    return o;
  },
  readableOne: async (o = r()) => {
    await ev(o, 'readable');
    o.read(1);
    return o;
  },
  unshifted: async (o = r()) => {
    await ev(o, 'readable');
    o.unshift(Buffer.from('U'));
    return o;
  },
  ended: async (o = r()) => {
    o.resume();
    await ev(o, 'end');
    return o;
  },
  closed: async (o = r()) => {
    o.resume();
    await ev(o, 'close');
    return o;
  },
  closeCalled: (o = r()) => {
    o.close();
    return o;
  },
  closeCalledReading: async (o = r()) => {
    await chunk(o);
    o.close();
    return o;
  },
  empty: () => r({}, ''),
  emptyEnded: async (o = r({}, '')) => {
    o.resume();
    await ev(o, 'end');
    return o;
  },
  noHighWaterMark: () => r({ highWaterMark: 0 }),
  window: () => r({ start: 2, end: 6 }),
  pastEnd: () => r({ start: 100 }),
  encoded: () => r({ encoding: 'utf8', highWaterMark: 3 }, 'aé😀b'),
  encodedLate: async (o = r({ highWaterMark: 3 }, 'aé😀b')) => {
    await ev(o, 'open');
    o.setEncoding('utf8');
    return o;
  },
  noEmitClose: () => r({ emitClose: false }),
  noEmitCloseEnded: async (o = r({ emitClose: false })) => {
    o.resume();
    await ev(o, 'end');
    return o;
  },
  noAutoClose: () => r({ autoClose: false }),
  noAutoCloseEnded: async (o = r({ autoClose: false })) => {
    o.resume();
    await ev(o, 'end');
    return o;
  },
  byFd: () => {
    fs.writeFileSync(P(), TEXT);
    return r({ fd: fs.openSync(P(), 'r') }, null);
  },
  byFdMidway: () => {
    fs.writeFileSync(P(), TEXT);
    const fd = fs.openSync(P(), 'r');
    fs.readSync(fd, Buffer.alloc(3), 0, 3, null);
    return r({ fd }, null);
  },
  directory: () => r({}, null, dir),
  directoryFailed: async (o = r({}, null, dir)) => {
    o.resume();
    await ev(o, 'error');
    return o;
  },
  openFailNew: () => r({}, null, P('none')),
  openFail: async (o = r({}, null, P('none'))) => {
    await ev(o, 'error');
    return o;
  },
  openFailClosed: async (o = r({}, null, P('none'))) => {
    await ev(o, 'close');
    return o;
  },
  readFailNew: () => r({ fs: failing('read') }),
  readFail: async (o = r({ fs: failing('read') })) => {
    o.resume();
    await ev(o, 'error');
    return o;
  },
  readFailClosed: async (o = r({ fs: failing('read') })) => {
    o.resume();
    await ev(o, 'close');
    return o;
  },
  closeFail: () => r({ fs: failing('close') }),
  destroyed: (o = r()) => {
    o.destroy();
    return o;
  },
  destroyedOpen: async (o = r()) => {
    await ev(o, 'open');
    o.destroy();
    return o;
  },
  destroyedInFlight: async (o = r()) => {
    await ev(o, 'open');
    o.read();
    o.destroy();
    return o;
  },
  destroyedReading: async (o = r()) => {
    await chunk(o);
    o.destroy();
    return o;
  },
  destroyedError: async (o = r()) => {
    await chunk(o);
    o.destroy(FAIL());
    return o;
  },
  destroyedClosed: async (o = r()) => {
    o.destroy();
    await ev(o, 'close');
    return o;
  },
  aborted: () => r({ signal: AbortSignal.abort() }),
  abortedReading: async () => {
    const ac = new AbortController();
    const o = r({ signal: ac.signal });
    await chunk(o);
    ac.abort();
    return o;
  },
};

const ok = (p) =>
  p.then(
    (v) => (v === undefined ? 'ok' : `ok ${v}`),
    (e) => `rejects ${e2s(e)}`,
  );
const cb = (f) =>
  new Promise((done) =>
    f((...a) => done(`${a[0] ? `cb ${e2s(a[0])}` : 'ok'}${a.length > 1 ? ` ${a[1]}` : ''}`)),
  );
const heard = (d) => d.on('error', (e) => L.push(`its error ${e2s(e)}`));
const shape = (d, o) => `same=${d === o} readable=${d.readable} writable=${d.writable}`;
const collect = async (d) => {
  let out = '';
  try {
    for await (const c of d)
      out += typeof c === 'string' ? `<${c}>` : Buffer.from(c).toString('latin1');
  } catch (e) {
    return `${JSON.stringify(out)} threw ${e2s(e)}`;
  }
  return JSON.stringify(out);
};
const read = async (d) => `ended ${await collect(heard(d))}`;
const sink = () => new PassThrough().resume();
const pair = (o) => heard(Duplex.from({ readable: Readable.from(['x']), writable: o }));
const z = () => Readable.from(['z']);
const aborting = (o) => {
  const ac = new AbortController();
  const same = addAbortSignal(ac.signal, o) === o;
  ac.abort();
  return `same=${same}`;
};
const WRITE_OPS = {
  members: (o) =>
    [
      o.writable,
      o.writableEnded,
      o.writableFinished,
      o.writableLength,
      o.writableNeedDrain,
      o.destroyed,
      o.closed,
      e2s(o.errored),
      o.pending,
      typeof o.fd,
      o.autoClose,
      stream.isWritable(o),
      stream.isReadable(o),
      stream.isErrored(o),
      o instanceof Writable,
    ].join(),
  nothing: () => 'nothing',
  write: (o) => cb((f) => o.write('W', f)),
  writes: (o) => {
    const got = [];
    for (const c of ['1', '2', '3']) o.write(c, (e) => got.push(e2s(e)));
    return drained().then(() => got.join());
  },
  end: (o) => cb((f) => o.end('E', f)),
  endThenEnd: (o) =>
    cb((f) => {
      o.end('E');
      return o.end(f);
    }),
  close: (o) => cb((f) => o.close(f)),
  destroy: (o) => cb((f) => finished(o.destroy(), f)),
  destroyError: (o) => cb((f) => finished(o.destroy(FAIL()), f)),
  destroySoon: (o) =>
    cb((f) => {
      o.destroySoon();
      return finished(o, f);
    }),
  finished: (o) => cb((f) => finished(o, f)),
  finishedPromise: (o) => ok(sp.finished(o)),
  finishedWritable: (o) => cb((f) => finished(o, { readable: false }, f)),
  finishedNoError: (o) => cb((f) => finished(o, { error: false }, f)),
  finishedLate: async (o) => {
    await ev(o, 'close');
    return cb((f) => finished(o, f));
  },
  finishedThenEnd: (o) =>
    cb((f) => {
      finished(o, f);
      return o.end('t');
    }),
  finishedThenWrite: (o) =>
    cb((f) => {
      finished(o, f);
      return o.write('t', () => o.end());
    }),
  finishedThenDestroy: (o) =>
    cb((f) => {
      finished(o, f);
      return o.destroy();
    }),
  pipelineInto: (o) => cb((f) => pipeline(z(), o, f)),
  pipelineEmpty: (o) => cb((f) => pipeline(Readable.from([]), o, f)),
  pipelinePromise: (o) => ok(sp.pipeline(z(), o)),
  pipelineNoEnd: (o) => ok(sp.pipeline(z(), o, { end: false })),
  pipelineThrough: (o) => cb((f) => pipeline(z(), new PassThrough(), o, f)),
  pipelineGen: (o) =>
    ok(
      sp.pipeline(async function* () {
        yield 'z';
      }, o),
    ),
  pipelineFailing: (o) =>
    cb((f) =>
      pipeline(
        async function* () {
          yield 'z';
          throw FAIL();
        },
        o,
        f,
      ),
    ),
  pipeFinished: (o) =>
    cb((f) => {
      z().pipe(o);
      return finished(o, f);
    }),
  pipeFinishedLater: async (o) => {
    const s = z();
    s.pipe(o);
    await sp.finished(s);
    return ok(sp.finished(o));
  },
  legacyPipe: (o) => {
    const s = new stream.Stream();
    s.pipe(o, { end: false });
    s.emit('data', 'L');
    return 'piped';
  },
  legacyPipeEnd: (o) =>
    cb((f) => {
      const s = new stream.Stream();
      s.pipe(o);
      finished(o, f);
      s.emit('data', 'L');
      s.emit('end');
    }),
  addAbortSignal: aborting,
  compose: (o) => shape(heard(compose(o)), o),
  composeWrite: (o) => cb((f) => heard(compose(o)).write('W', f)),
  composeEnd: (o) => cb((f) => heard(compose(o)).end('E', f)),
  composeFinished: (o) => cb((f) => finished(heard(compose(o)), f)),
  composeRead: (o) => read(compose(o)),
  composeInto: (o) => shape(heard(compose(new PassThrough(), o)), o),
  composeIntoEnd: (o) => cb((f) => heard(compose(new PassThrough(), o)).end('T', f)),
  composeIntoFinished: (o) =>
    cb((f) => {
      const d = heard(compose(new PassThrough(), o));
      finished(d, f);
      d.end('T');
    }),
  from: (o) => shape(heard(Duplex.from(o)), o),
  fromEnd: (o) => cb((f) => heard(Duplex.from(o)).end('F', f)),
  fromFinished: (o) => cb((f) => finished(heard(Duplex.from(o)), f)),
  pairWritable: (o) => shape(pair(o), o),
  pairWrite: (o) => cb((f) => pair(o).write('D', f)),
  pairEnd: (o) => cb((f) => pair(o).end('D', f)),
  pairFinished: (o) =>
    cb((f) => {
      const d = pair(o).resume();
      finished(d, f);
      d.end('D');
    }),
  pairPipeline: (o) => cb((f) => pipeline(Readable.from(['q']), pair(o), sink(), f)),
  asyncDispose: (o) => ok(o[Symbol.asyncDispose]()),
  writableToWeb: (o) => Object.prototype.toString.call(Writable.toWeb(o)),
};
const READ_OPS = {
  members: (o) =>
    [
      o.readable,
      o.readableEnded,
      o.readableFlowing,
      o.readableLength,
      o.readableDidRead,
      o.readableEncoding,
      o.destroyed,
      o.closed,
      e2s(o.errored),
      o.pending,
      typeof o.fd,
      o.bytesRead,
      o.autoClose,
      o.isPaused(),
      stream.isReadable(o),
      stream.isWritable(o),
      stream.isDisturbed(o),
      o instanceof Readable,
    ].join(),
  nothing: () => 'nothing',
  data: (o) => {
    let t = '';
    o.on('data', (c) => {
      t += `|${c}`;
    });
    return drained().then(() => t);
  },
  readableLoop: (o) => {
    let t = '';
    o.on('readable', () => {
      for (let c = o.read(); c !== null; c = o.read()) t += `|${c}`;
    });
    return drained().then(() => t);
  },
  readBytes: (o) => {
    let t = '';
    o.on('readable', () => {
      for (let c = o.read(3); c !== null; c = o.read(3)) t += `|${c}`;
    });
    return drained().then(() => t);
  },
  resume: (o) => cb((f) => finished(o.resume(), f)),
  close: (o) => cb((f) => o.close(f)),
  closeTwice: (o) =>
    cb((f) => {
      o.close();
      return o.close(f);
    }),
  destroy: (o) => cb((f) => finished(o.destroy(), f)),
  destroyError: (o) => cb((f) => finished(o.destroy(FAIL()), f)),
  finished: (o) => cb((f) => finished(o, f)),
  finishedPromise: (o) => ok(sp.finished(o)),
  finishedReadable: (o) => cb((f) => finished(o, { writable: false }, f)),
  finishedNoError: (o) => cb((f) => finished(o, { error: false }, f)),
  finishedLate: async (o) => {
    await ev(o, 'close');
    return cb((f) => finished(o, f));
  },
  finishedThenResume: (o) =>
    cb((f) => {
      finished(o, f);
      return o.resume();
    }),
  finishedThenDestroy: (o) =>
    cb((f) => {
      finished(o, f);
      return o.destroy();
    }),
  pipelineFrom: (o) => cb((f) => pipeline(o, sink(), f)),
  pipelineFromPromise: (o) => ok(sp.pipeline(o, sink())),
  pipelineThrough: (o) => cb((f) => pipeline(o, new PassThrough(), sink(), f)),
  pipelineGen: (o) =>
    ok(
      sp.pipeline(
        o,
        async function* (s) {
          for await (const c of s) yield c;
        },
        collect,
      ),
    ),
  pipelineFile: async (o) => {
    const given = [];
    const emit = o.emit;
    o.emit = function (event, ...args) {
      if (event === 'data') given.push(Buffer.from(args[0]));
      return Reflect.apply(emit, this, [event, ...args]);
    };
    const out = fs.createWriteStream(P('copy'));
    const v = await ok(sp.pipeline(o, out));
    if (!fs.existsSync(P('copy'))) return `${v} absent`;
    const copy = fs.readFileSync(P('copy'));
    // The bytes the copy's stream counted are in it, in every Node run.
    const kept = copy.length >= out.bytesWritten ? '' : ' NOT IN THE FILE';
    // Rejected, the pipeline destroyed the copy's stream mid-flight: its buffered chunks dropped, a
    // write in flight landing when the thread pool gets to it. What a cell may say then is a prefix
    // of what the source gave it.
    const prefix =
      v.startsWith('rejects') && copy.equals(Buffer.concat(given).subarray(0, copy.length));
    return `${v} ${prefix ? 'copy a prefix of the source' : copy.toString('utf8')}${kept}`;
  },
  pipelineFailing: (o) =>
    cb((f) =>
      pipeline(
        o,
        async () => {
          throw FAIL();
        },
        f,
      ),
    ),
  pipeFrom: (o) => {
    const s = o.pipe(sink());
    return new Promise((done) => s.on('finish', () => done('sink finished')));
  },
  pipeFile: (o) => {
    const s = o.pipe(fs.createWriteStream(P('copy')));
    return new Promise((done) =>
      s.on('close', () => done(`closed ${fs.readFileSync(P('copy'), 'utf8')}`)),
    );
  },
  pipeUnpipe: (o) => {
    const s = new PassThrough();
    o.pipe(s);
    o.unpipe(s);
    return `${o.readableFlowing}`;
  },
  forAwait: (o) => collect(o),
  forAwaitBreak: async (o) => {
    for await (const c of o) return `broke at ${String(c)}`;
    return 'no chunk';
  },
  iteratorKeep: async (o) => {
    for await (const c of o.iterator({ destroyOnReturn: false }))
      return `broke at ${String(c)} destroyed=${o.destroyed}`;
    return 'no chunk';
  },
  toArray: (o) => ok(o.toArray().then((a) => a.map(String).join('|'))),
  map: (o) =>
    ok(
      o
        .map((c) => `(${c})`)
        .toArray()
        .then((a) => a.join('')),
    ),
  readableFrom: (o) => read(Readable.from(o)),
  wrap: (o) => read(new Readable().wrap(o)),
  setEncoding: (o) => {
    let t = '';
    o.setEncoding('hex').on('data', (c) => {
      t += `|${c}`;
    });
    return drained().then(() => t);
  },
  addAbortSignal: aborting,
  compose: (o) => shape(heard(compose(o)), o),
  composeRead: (o) => read(compose(o)),
  composeOutOf: (o) => read(compose(o, new PassThrough())),
  composeFinished: (o) => cb((f) => finished(heard(compose(o)), f)),
  from: (o) => shape(heard(Duplex.from(o)), o),
  fromRead: (o) => read(Duplex.from(o)),
  fromFinished: (o) => cb((f) => finished(heard(Duplex.from(o)).resume(), f)),
  pairReadable: (o) => shape(heard(Duplex.from({ readable: o, writable: new PassThrough() })), o),
  pairRead: (o) => read(Duplex.from({ readable: o, writable: new PassThrough() })),
  pairFinished: (o) =>
    cb((f) =>
      finished(
        heard(Duplex.from({ readable: o, writable: sink() }))
          .resume()
          .end(),
        f,
      ),
    ),
  asyncDispose: (o) => ok(o[Symbol.asyncDispose]()),
  readableToWeb: (o) => Object.prototype.toString.call(Readable.toWeb(o)),
};
const OBJECTS = { 'fs.WriteStream': [WRITE, WRITE_OPS], 'fs.ReadStream': [READ, READ_OPS] };

/** The whole file: its text, or its length and digest. */
const text = (f) => {
  if (!fs.existsSync(f)) return 'absent';
  const t = fs.readFileSync(f);
  return t.length > 24
    ? `${t.length}B:${require('node:crypto').createHash('sha256').update(t).digest('hex').slice(0, 16)}`
    : JSON.stringify(t.toString('utf8'));
};
async function cell(make, op) {
  L = [];
  let o;
  let v;
  let landed = '';
  try {
    o = await make();
    const before = o.bytesWritten;
    v = await Promise.race([
      Promise.resolve(op(o)).then((x) => {
        if (typeof before === 'number') {
          const size = fs.existsSync(P()) ? fs.statSync(P()).size : 0;
          // The bytes the stream says are written are in the file.
          landed = ` landed=${o.bytesWritten}${size < o.bytesWritten ? ' NOT IN THE FILE' : ''}`;
        }
        return x;
      }),
      drained().then(() => 'does not settle'),
    ]);
  } catch (e) {
    v = `threw ${e2s(e)}`;
  }
  await drained();
  const end = `destroyed=${o?.destroyed} closed=${o?.closed} errored=${e2s(o?.errored)}${typeof o?.bytesWritten === 'number' ? ` bytes=${o.bytesWritten}` : ''}${typeof o?.bytesRead === 'number' ? ` read=${o.bytesRead}` : ''}`;
  if (v === 'does not settle' && L.some((l) => l.startsWith('uncaught ')))
    v = 'throws uncaught, unsettled';
  return `${v}${landed} [${L.join()}] ${end}${name === 'fs.WriteStream' ? ` file=${text(P())}` : ''}`;
}
if (name === 'list')
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(OBJECTS).map(([k, [s, o]]) => [k, [Object.keys(s), Object.keys(o)]]),
      ),
    ),
  );
else
  (async () => {
    const [states, ops] = OBJECTS[name];
    for (const [state, make] of Object.entries(states)) {
      dir = `${name}-${opName}-${state}`;
      fs.mkdirSync(dir);
      console.log(`${state} => ${await cell(make, ops[opName])}`);
    }
  })();
