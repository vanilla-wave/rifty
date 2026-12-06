// `node stream-lifecycle.cjs <op> <object> <state> [...]`: each operation of `node:stream` over one object that
// is a stream in Node and none of the core's in the isolate guest, in one state of its life. One line a cell,
// printed when the process has run out of work: the outcome and what else was heard. «does not settle» is
// the operation still pending then: no clock.
const fs = require('node:fs');
const stream = require('node:stream');
const sp = require('node:stream/promises');
const { compose, Duplex, Readable, Writable, PassThrough, finished, pipeline, addAbortSignal } =
  stream;
const e2s = (e) => (e ? (e.code ?? (e.feature ? `${e.name} ${e.feature}` : e.name)) : String(e));
const ev = (o, n) => new Promise((r) => o.once(n, r));
const cells = [];
process.on('uncaughtException', (e) => {
  for (const c of cells) c.log.push(`uncaught ${e2s(e)}`);
});

/** The states of each object and the operations, for one cell. */
function table(c) {
  const L = c.log;
  const heard = (d) => {
    d.on('error', (e) => L.push(`error ${e2s(e)}`));
    return d;
  };
  const std = (n) => ({
    fresh: () => process[n],
    written: () => {
      process[n].write('w');
      return process[n];
    },
    finishEmitted: () => {
      process[n].emit('finish');
      return process[n];
    },
    closeEmitted: () => {
      process[n].emit('close');
      return process[n];
    },
    errorEmitted: () => {
      const o = process[n].on('error', () => {});
      o.emit('error', new Error('x'));
      return o;
    },
    cleared: () => {
      process[n].writable = false;
      return process[n];
    },
    clearedSet: () => {
      process[n].writable = false;
      process[n].writable = true;
      return process[n];
    },
    ended: () => {
      process[n].end();
      return process[n];
    },
    destroyed: () => {
      process[n].destroy();
      return process[n];
    },
    closedFd: () => {
      fs.closeSync(process[n].fd);
      return process[n];
    },
  });
  const STDIN = {
    fresh: () => process.stdin,
    reading: () => process.stdin.on('data', () => {}),
    ended: async () => {
      const o = process.stdin.on('data', () => {});
      await ev(o, 'end');
      return o;
    },
    paused: () => {
      const o = process.stdin.on('data', () => {});
      o.pause();
      return o;
    },
    closeEmitted: () => {
      process.stdin.emit('close');
      return process.stdin;
    },
    endEmitted: () => {
      process.stdin.emit('end');
      return process.stdin;
    },
    cleared: () => {
      process.stdin.readable = false;
      return process.stdin;
    },
    destroyed: () => {
      process.stdin.destroy();
      return process.stdin;
    },
  };
  const STATES = {
    'process.stdout': std('stdout'),
    'process.stderr': std('stderr'),
    'process.stdin': STDIN,
  };
  const cb = (f) => new Promise((done) => f((...a) => done(`cb ${e2s(a[0])}`)));
  const ok = (p) =>
    p.then(
      () => 'ok',
      (e) => `rejects ${e2s(e)}`,
    );
  const shape = (d, o) => `same=${d === o} readable=${d.readable} writable=${d.writable}`;
  const read = async (d) => {
    let out = '';
    for await (const c of heard(d)) out += Buffer.from(c).toString('latin1').slice(0, 5);
    return `ended ${JSON.stringify(out)}`;
  };
  const sink = () => new PassThrough().resume();
  const pair = (o) => heard(Duplex.from({ readable: Readable.from(['x']), writable: o }));
  const W = {
    predicates: (o) =>
      [o.writable, stream.isWritable(o), stream.isReadable(o), stream.isErrored(o)].join(),
    finished: (o) => cb((f) => finished(o, f)),
    finishedPromise: (o) => ok(sp.finished(o)),
    finishedWritable: (o) => cb((f) => finished(o, { readable: false }, f)),
    finishedNoError: (o) => cb((f) => finished(o, { error: false }, f)),
    finishedThenEnd: (o) =>
      cb((f) => {
        finished(o, f);
        o.end('t');
      }),
    finishedThenWrite: (o) =>
      cb((f) => {
        finished(o, f);
        o.write('t', () => o.end());
      }),
    finishedThenDestroy: (o) =>
      cb((f) => {
        finished(o, f);
        o.destroy();
      }),
    pipelineInto: (o) => cb((f) => pipeline(Readable.from(['z']), o, f)),
    pipelineEmpty: (o) => cb((f) => pipeline(Readable.from([]), o, f)),
    pipelinePromise: (o) => ok(sp.pipeline(Readable.from(['z']), o)),
    pipelineNoEnd: (o) => ok(sp.pipeline(Readable.from(['z']), o, { end: false })),
    pipelineThrough: (o) => cb((f) => pipeline(Readable.from(['z']), new PassThrough(), o, f)),
    pipelineGen: (o) =>
      ok(
        sp.pipeline(async function* () {
          yield 'z';
        }, o),
      ),
    pipeFinished: (o) =>
      cb((f) => {
        Readable.from(['p']).pipe(o);
        finished(o, f);
      }),
    pipeFinishedLater: async (o) => {
      const r = Readable.from(['p']);
      r.pipe(o);
      await sp.finished(r);
      return ok(sp.finished(o));
    },
    legacyPipe: (o) =>
      new Promise((done) => {
        const s = new stream.Stream();
        s.pipe(o, { end: false });
        s.emit('data', 'L');
        setTimeout(done, 60, 'piped');
      }),
    legacyPipeEnd: (o) =>
      cb((f) => {
        const s = new stream.Stream();
        s.pipe(o);
        finished(o, f);
        s.emit('data', 'L');
        s.emit('end');
      }),
    addAbortSignal: (o) => {
      const ac = new AbortController();
      o.on('error', (e) => L.push(`error ${e2s(e)}`));
      const same = addAbortSignal(ac.signal, o) === o;
      ac.abort();
      return new Promise((d) => setTimeout(d, 60, `same=${same}`));
    },
    compose: (o) => shape(heard(compose(o)), o),
    composeWrite: (o) => cb((f) => heard(compose(o)).write('W', f)),
    composeEnd: (o) =>
      cb((f) => {
        const d = heard(compose(o));
        d.end('E', f);
      }),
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
    writableToWeb: (o) => Object.prototype.toString.call(Writable.toWeb(o)),
  };
  const R = {
    predicates: (o) =>
      [o.readable, stream.isReadable(o), stream.isWritable(o), stream.isErrored(o)].join(),
    finished: W.finished,
    finishedPromise: W.finishedPromise,
    finishedReadable: (o) => cb((f) => finished(o, { writable: false }, f)),
    pipelineFrom: (o) => cb((f) => pipeline(o, sink(), f)),
    pipelineFromPromise: (o) => ok(sp.pipeline(o, sink())),
    pipelineInto: W.pipelineInto,
    addAbortSignal: W.addAbortSignal,
    compose: W.compose,
    composeRead: W.composeRead,
    composeOutOf: (o) => read(compose(o, new PassThrough())),
    composeFinished: W.composeFinished,
    from: W.from,
    fromRead: (o) => read(Duplex.from(o)),
    fromFinished: W.fromFinished,
    pairReadable: (o) => shape(heard(Duplex.from({ readable: o, writable: new PassThrough() })), o),
    pairRead: (o) => read(Duplex.from({ readable: o, writable: new PassThrough() })),
    pairReadFinished: (o) =>
      cb((f) =>
        finished(
          heard(Duplex.from({ readable: o, writable: new PassThrough() }).resume()).end(),
          f,
        ),
      ),
    pairTransportWrite: (o) =>
      cb((f) => Duplex.from({ readable: o, writable: process.stdout }).write('', f)),
    pairSinkWrite: (o) =>
      new Promise((done) => {
        const w = new PassThrough().on('data', (c) => done(`sink ${c}`));
        heard(Duplex.from({ readable: o, writable: w })).write('k');
      }),
    pairSinkEnd: (o) =>
      cb((f) => {
        const w = new PassThrough().resume();
        heard(Duplex.from({ readable: o, writable: w })).end('k', f);
      }),
    forAwait: (o) => read(o),
    readableFrom: (o) => read(Readable.from(o)),
    pipeFrom: (o) => {
      const s = sink();
      o.pipe(s);
      return new Promise((d) => s.on('finish', () => d('sink finished')));
    },
  };
  return { STATES, W, R };
}

async function run(c) {
  const { STATES, W, R } = table(c);
  try {
    const o = await STATES[c.name][c.state]();
    c.reached = true;
    c.v = await (c.name === 'process.stdin' ? R : W)[c.op](o);
  } catch (e) {
    c.v = `threw ${e2s(e)}`;
  }
}
const argv = process.argv.slice(2);
if (argv[0] === 'list') {
  const { STATES, W, R } = table({ log: [] });
  console.log(
    JSON.stringify(
      Object.entries(STATES).flatMap(([n, s]) =>
        Object.keys(n === 'process.stdin' ? R : W).flatMap((o) =>
          Object.keys(s).map((k) => [o, n, k]),
        ),
      ),
    ),
  );
} else {
  for (let i = 0; i < argv.length; i += 3) {
    const [op, name, state] = argv.slice(i, i + 3);
    cells.push({ op, name, state, log: [] });
  }
  for (const c of cells) run(c);
  process.on('exit', () => {
    for (const c of cells) {
      let v = c.v ?? (c.reached ? 'does not settle' : 'state not reached');
      // Loud: by default the uncaught throw ends the process; only a program with a handler goes on.
      if (c.v === undefined && c.log.some((l) => l.startsWith('uncaught ')))
        v = 'throws uncaught, unsettled';
      const log = c.log.length > 0 ? ` [${c.log.join('; ')}]` : '';
      fs.writeSync(
        c.name === 'process.stdout' ? 2 : 1,
        `@@${c.op} ${c.name} ${c.state} => ${v}${log}\n`,
      );
    }
    process.exitCode = 0;
  });
}
