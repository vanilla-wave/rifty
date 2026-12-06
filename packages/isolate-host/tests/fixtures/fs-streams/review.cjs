// `node review.cjs [turns]`: what PR #516's outside review, rounds 1–2, found on rifty's hand-written file stream under
// Node's core, as rows against live Node: `<row> => <value>`. Each row ends when the loop has run out of work
// (`lifecycle.cjs`); the libraries are in `./eos`, `./rs3`, `./rs4` (their installed closures).
const fs = require('node:fs');
const {
  compose,
  Duplex,
  finished,
  PassThrough,
  pipeline,
  Readable,
  Transform,
  Writable,
} = require('node:stream');
const sp = require('node:stream/promises');
const { once } = require('node:events');
const turns = Number(process.argv[2] ?? 0);
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done());
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
let L = [];
const say = (v) => L.push(v);
const e2s = (e) => (e ? (e.code ?? e.message ?? e.name) : String(e));
const cb = (label) => (e) => say(`${label} ${e2s(e)}`);
const settled = (label, p) =>
  p.then(
    () => say(`${label} ok`),
    (e) => say(`${label} rejects ${e2s(e)}`),
  );
const heard = (label, s) => s.on('error', (e) => say(`${label} error ${e2s(e)}`));
let n = 0;
const file = () => `f${n++}`;
const text = (f) => (fs.existsSync(f) ? JSON.stringify(fs.readFileSync(f, 'utf8')) : 'absent');
const failing = () =>
  new Transform({
    transform(_c, _e, k) {
      k(new Error('t'));
    },
  });
/** `count` rows, each after the stream has landed the one before: no row races the pool. */
const rows = (count, ws) =>
  async function* () {
    for (let i = 0; i < count; i++) {
      yield `row ${i}\n`;
      await new Promise((r) => ws.landing.push(r));
    }
  };
/** `act` once the stream has landed `count` writes: the review's «after N ms», without a clock. */
const landed = (ws, count, act) => {
  let done = 0;
  let left = count;
  ws.landing = [];
  for (const key of ['_write', '_writev']) {
    const own = ws[key];
    if (typeof own !== 'function') continue;
    ws[key] = function (...a) {
      const k = a.pop();
      return Reflect.apply(own, this, [
        ...a,
        (er) => {
          k(er);
          done += key === '_write' ? 1 : a[0].length;
          for (const next of ws.landing.splice(0)) next();
          if (done >= left && left > 0) {
            left = 0;
            act();
          }
        },
      ]);
    };
  }
};
/** Rows `row 0`… in order and at least `min` of them, or the text: how many land before a stop is the pool's. */
const rowsOf = (f, min) => {
  const t = fs.readFileSync(f, 'utf8');
  const lines = t.split('\n').slice(0, -1);
  return lines.length >= min && lines.every((l, i) => l === `row ${i}`) && t.endsWith('\n')
    ? `rows 0… in order, ${min} or more`
    : JSON.stringify(t);
};
const lib = (dir, name) => {
  try {
    return require(`./${dir}/node_modules/${name}`);
  } catch {
    return undefined;
  }
};
process.on('uncaughtException', (e) => say(`uncaught ${e2s(e)}`));
const ROWS = {
  'A once(finish) beside pipeline, its source destroyed with an error': (f) => {
    const ws = fs.createWriteStream(f);
    const src = new Readable({ read() {} });
    pipeline(src, ws, cb('cb'));
    settled('once', once(ws, 'finish'));
    src.push('x');
    landed(ws, 1, () => src.destroy(new Error('src')));
  },
  'B ws error under a failing Transform': (f) => {
    const ws = heard('ws', fs.createWriteStream(f));
    pipeline(Readable.from(['a']), failing(), ws, cb('cb'));
  },
  'B the same through readable-stream 3': (f) => {
    const rs = lib('rs3', 'readable-stream');
    const ws = heard('ws', fs.createWriteStream(f));
    rs.pipeline(
      rs.Readable.from(['a']),
      new rs.Transform({ transform: (_c, _e, k) => k(new Error('t')) }),
      ws,
      cb('cb'),
    );
  },
  'B the same through readable-stream 4': (f) => {
    const rs = lib('rs4', 'readable-stream');
    const ws = heard('ws', fs.createWriteStream(f));
    rs.pipeline(
      rs.Readable.from(['a']),
      new rs.Transform({ transform: (_c, _e, k) => k(new Error('t')) }),
      ws,
      cb('cb'),
    );
  },
  'C promises.pipeline, a failing Transform, emitClose false': (f) => {
    settled(
      'p',
      sp.pipeline(Readable.from(['a']), failing(), fs.createWriteStream(f, { emitClose: false })),
    );
  },
  'F end in open, then pipeline of nothing': (f) => {
    const ws = fs.createWriteStream(f);
    ws.on('open', () => {
      ws.end('hello');
      pipeline(Readable.from([]), ws, cb('cb'));
    });
  },
  'F the same, emitClose false': (f) => {
    const ws = fs.createWriteStream(f, { emitClose: false });
    ws.on('open', () => {
      ws.end('hello');
      pipeline(Readable.from([]), ws, cb('cb'));
    });
  },
  'D promises.pipeline of a generator, its signal aborted midway': async (f) => {
    const ws = fs.createWriteStream(f);
    const ac = new AbortController();
    landed(ws, 3, () => ac.abort());
    await settled('p', sp.pipeline(rows(30, ws), ws, { signal: ac.signal }));
    await drained();
    say(rowsOf(f, 3));
  },
  'E the same with no signal, the stream destroyed midway': (f) => {
    const ws = fs.createWriteStream(f);
    landed(ws, 3, () => ws.destroy());
    return settled('p', sp.pipeline(rows(30, ws), ws))
      .then(drained)
      .then(() => say(rowsOf(f, 3)));
  },
  'H Duplex.from with the stream writable, a write, the stream destroyed': (f) => {
    const ws = fs.createWriteStream(f);
    const d = heard('d', Duplex.from({ readable: Readable.from(['x']), writable: ws }));
    d.write('w');
    ws.destroy();
    finished(d, cb('finished'));
  },
  'H compose of the stream, destroyed': (f) => {
    const ws = fs.createWriteStream(f);
    const d = heard('d', compose(ws));
    d.write('w');
    ws.destroy();
    finished(d, cb('finished'));
  },
  'G write, end, writable cleared, finished': (f) => {
    const ws = fs.createWriteStream(f);
    ws.write('a');
    ws.end('hello');
    ws.writable = false;
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
  },
  'G a subclass that clears writable in end()': (f) => {
    class C extends fs.WriteStream {
      end(...a) {
        const r = super.end(...a);
        this.writable = false;
        return r;
      }
    }
    const ws = new C(f);
    ws.end('hello');
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
  },
  'G a subclass that clears writable in its constructor': (f) => {
    class C extends fs.WriteStream {
      constructor(...a) {
        super(...a);
        this.writable = false;
      }
    }
    const ws = new C(f);
    ws.end('hello');
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
  },
  'G a partial write, writable cleared, never ended': (f) => {
    const ws = fs.createWriteStream(f);
    ws.write('partial');
    ws.writable = false;
    finished(ws, cb('finished'));
  },
  'state open, ended, unfinished: finished': async (f) => {
    const ws = fs.createWriteStream(f);
    await once(ws, 'open');
    ws.end('hello');
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
  },
  'state open, ended, unfinished: finished then end': async (f) => {
    const ws = fs.createWriteStream(f);
    await once(ws, 'open');
    ws.end('hello');
    finished(ws, cb('finished'));
    ws.end('t', cb('end'));
  },
  'state open, ended, unfinished: finished then write': async (f) => {
    const ws = heard('ws', fs.createWriteStream(f));
    await once(ws, 'open');
    ws.end('hello');
    finished(ws, cb('finished'));
    ws.write('t', cb('write'));
  },
  'state open, ended, unfinished: pipeline into it': async (f) => {
    const ws = fs.createWriteStream(f);
    await once(ws, 'open');
    ws.end('hello');
    pipeline(Readable.from(['z']), ws, cb('cb'));
  },
  'state open, destroyed: finished': async (f) => {
    const ws = fs.createWriteStream(f);
    await once(ws, 'open');
    ws.destroy();
    finished(ws, cb('finished'));
  },
  'state open, destroy(err): finished': async (f) => {
    const ws = heard('ws', fs.createWriteStream(f));
    await once(ws, 'open');
    ws.destroy(new Error('mine'));
    finished(ws, cb('finished'));
  },
  'state emitClose false, ended: finished': async (f) => {
    const ws = fs.createWriteStream(f, { emitClose: false });
    ws.end('hello');
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
  },
  'state append: finished after end': async (f) => {
    fs.writeFileSync(f, 'old');
    const ws = fs.createWriteStream(f, { flags: 'a' });
    ws.end('new');
    finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)} ${ws.bytesWritten}`));
  },
  'bytesWritten after finish': async (f) => {
    const ws = fs.createWriteStream(f);
    ws.end('hello');
    await once(ws, 'finish');
    say(`${ws.bytesWritten} ${text(f)}`);
  },
  'end-of-stream over a fresh stream, then destroyed': (f) => {
    const eos = lib('eos', 'end-of-stream');
    const ws = fs.createWriteStream(f);
    eos(ws, cb('eos'));
    ws.destroy();
  },
  'end-of-stream after end, at the bytes': (f) => {
    const eos = lib('eos', 'end-of-stream');
    const ws = fs.createWriteStream(f);
    eos(ws, (e) => say(`eos ${e2s(e)} ${text(f)}`));
    ws.end('hello');
  },
  'readable-stream 3 finished over a fresh stream, then destroyed': (f) => {
    const rs = lib('rs3', 'readable-stream');
    const ws = fs.createWriteStream(f);
    rs.finished(ws, cb('finished'));
    ws.destroy();
  },
  'readable-stream 3 finished after end, at the bytes': (f) => {
    const rs = lib('rs3', 'readable-stream');
    const ws = fs.createWriteStream(f);
    rs.finished(ws, (e) => say(`finished ${e2s(e)} ${text(f)}`));
    ws.end('hello');
  },
  'readable-stream 4 finished over a fresh stream, then destroyed': (f) => {
    const rs = lib('rs4', 'readable-stream');
    const ws = fs.createWriteStream(f);
    rs.finished(ws, cb('finished'));
    ws.destroy();
  },
  'a Duplex over the stream (duplexify-like): its finish at the bytes': (f) => {
    const ws = fs.createWriteStream(f);
    const d = new Writable({
      write(c, e, k) {
        ws.write(c, e, k);
      },
      final(k) {
        ws.end(k);
      },
    });
    d.end('hello', () => say(`end ${text(f)}`));
  },
};
(async () => {
  for (const [name, run] of Object.entries(ROWS)) {
    L = [];
    const f = file();
    try {
      await run(f);
    } catch (e) {
      say(`threw ${e2s(e)}`);
    }
    await drained();
    const t = text(f);
    console.log(`${name} => ${L.join(', ') || '(nothing)'}${t.includes('row 3') ? '' : `; ${t}`}`);
  }
})();
