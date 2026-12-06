// `node drafts.cjs <turns>`: the repros of the drafts this unit absorbs (map §Absorption, 9r and 9w) and of
// the ones living on parked branches. `<draft>: <row> => <value>`.
const fs = require('node:fs');
const stream = require('node:stream');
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
fs.writeFileSync('in.txt', 'abcdefgh');
const e2s = (e) => (e ? (e.code ?? e.name) : String(e));
const log = (s, names = ['open', 'ready', 'data', 'end', 'finish', 'error', 'close']) => {
  const l = [];
  for (const n of names)
    s.on(n, (a) => l.push(n === 'data' ? `data ${a}` : n === 'error' ? `error ${e2s(a)}` : n));
  return l;
};
const state = (s) => `closed=${s.closed} destroyed=${s.destroyed} fd=${typeof s.fd}`;
const text = async (s) => {
  let t = '';
  try {
    for await (const c of s) t += `|${c}`;
  } catch (e) {
    t += ` threw ${e2s(e)}`;
  }
  return t;
};
const late = async (label, wait) => {
  const s = fs.createReadStream('in.txt', { highWaterMark: 4 });
  await wait(s);
  const l = log(s, ['data', 'end', 'close']);
  await drained();
  return l.join();
};
const hops = (n) => async () => {
  for (let i = 0; i < n; i++) await null;
};
const ROWS = {
  'fs-readstream-pipe-node-options: { end: false }': async () => {
    const d = new stream.PassThrough();
    const l = log(d, ['data', 'end', 'finish']);
    fs.createReadStream('in.txt').pipe(d, { end: false });
    await drained();
    return `${l} ended=${d.writableEnded} listeners=${d.listenerCount('drain')},${d.listenerCount('unpipe')}`;
  },
  'fs-readstream-pipe-node-options: into process.stdout': async () => {
    fs.createReadStream('in.txt').pipe(process.stdout);
    await drained();
    return 'written above';
  },
  'fs-readstream-set-encoding: utf8 over highWaterMark 1': async () => {
    fs.writeFileSync('u.txt', 'é😀');
    const s = fs.createReadStream('u.txt', { highWaterMark: 1 });
    return text(s.setEncoding('utf8'));
  },
  'isolate-host-fs-read-stream-needs-web-readablestream: data': () =>
    text(fs.createReadStream('in.txt')),
  'fs-stream-class-call-shape: apply': () => {
    const o = Object.create(fs.WriteStream.prototype);
    fs.WriteStream.apply(o, ['w.txt']);
    const r = [o.flags, o.mode, o.fd].join();
    o.end();
    return r;
  },
  'fs-stream-close-method-missing: members': () => {
    const r = fs.createReadStream('in.txt');
    const w = fs.createWriteStream('w2.txt');
    const v = [
      typeof r.close,
      typeof w.close,
      typeof r[Symbol.asyncIterator],
      typeof w.destroySoon,
    ].join();
    r.destroy();
    w.destroy();
    return v;
  },
  'fs-stream-close-method-missing: exceljs readFile': async () => {
    const s = fs.createReadStream('in.txt');
    const t = await text(s);
    s.close();
    await drained();
    return `${t} ${state(s)}`;
  },
  'fs-streams-not-node-streams: late data listener': async () => {
    const s = fs.createReadStream('in.txt');
    await drained();
    const l = log(s, ['data', 'end']);
    await drained();
    return l.join();
  },
  'fs-streams-not-node-streams: destroy(err) before open': async () => {
    const s = fs.createReadStream('in.txt');
    const l = log(s);
    s.destroy(Object.assign(new Error('m'), { code: 'EMINE' }));
    await drained();
    return `${l} ${e2s(s.errored)}`;
  },
  'fs-streams-not-node-streams: an open listener that throws': async () => {
    const s = fs.createReadStream('in.txt');
    const l = log(s);
    process.once('uncaughtException', (e) => l.push(`uncaught ${e.message}`));
    s.on('open', () => {
      throw new Error('boom');
    });
    await drained();
    return l.join();
  },
  'fs-streams-not-node-streams: finished arguments': async () => {
    const r = fs.createReadStream('in.txt');
    let n;
    stream.finished(r, (...a) => {
      n = a.length;
    });
    r.resume();
    await drained();
    return n;
  },
  'fs-streams-not-node-streams: pipeline copies': async () => {
    await sp.pipeline(fs.createReadStream('in.txt'), fs.createWriteStream('copy.txt'));
    return fs.readFileSync('copy.txt', 'utf8');
  },
  'fs-stream-autoclose-false: write, end': async () => {
    const s = fs.createWriteStream('ac.txt', { autoClose: false });
    const l = log(s);
    s.end('x');
    await drained();
    const v = `${l} ${state(s)}`;
    fs.closeSync(s.fd);
    return v;
  },
  'fs-stream-autoclose-false: write, close(cb)': async () => {
    const s = fs.createWriteStream('ac2.txt', { autoClose: false });
    const l = log(s);
    s.write('x');
    s.close(() => l.push(`cb ${state(s)}`));
    await drained();
    return l.join();
  },
  'fs-stream-autoclose-false: read to the end, then close(cb)': async () => {
    const s = fs.createReadStream('in.txt', { autoClose: false });
    const l = log(s);
    await drained();
    l.push(state(s));
    s.close((...a) => l.push(`cb(${a}) ${state(s)}`));
    await drained();
    return l.join();
  },
  'fs-stream-autoclose-false: the fd reused': async () => {
    const r = fs.createReadStream('in.txt', { autoClose: false, end: 3 });
    const first = await text(r);
    const second = await text(fs.createReadStream(null, { fd: r.fd }));
    return `${first} ${second}`;
  },
  'fs-readstream-preaborted-signal-sync-destroy: close': async () => {
    const s = fs.createReadStream('in.txt', { signal: AbortSignal.abort() });
    const l = log(s);
    s.close((e) => l.push(`cb ${e2s(e)}`));
    await drained();
    return l.join();
  },
  'fs-readstream-preaborted-signal-sync-destroy: destroy': async () => {
    const s = fs.createReadStream('in.txt', { signal: AbortSignal.abort() });
    const l = log(s);
    s.destroy();
    await drained();
    return l.join();
  },
  ...Object.fromEntries(
    [1, 2, 3, 4, 5].map((n) => [
      `fs-read-stream-flows-without-consumer: ${n} promise steps`,
      () => late('', hops(n)),
    ]),
  ),
  'fs-read-stream-flows-without-consumer: setTimeout': () =>
    late('', () => new Promise((r) => setTimeout(r))),
  'fs-read-stream-flows-without-consumer: setImmediate': () =>
    late('', () => new Promise((r) => setImmediate(r))),
  'fs-read-stream-flows-without-consumer: once open': () => late('', (s) => once(s, 'open')),
  'fs-read-stream-flows-without-consumer: an fs.promises call': () =>
    late('', () => fs.promises.stat('in.txt')),
  'fs-read-stream-flows-without-consumer: readable loop': async () => {
    let t = '';
    const s = fs.createReadStream('in.txt');
    s.on('readable', () => {
      for (let c = s.read(); c !== null; c = s.read()) t += c;
    });
    await drained();
    return t;
  },
  'fs-read-stream-flows-without-consumer: pipeline into an async generator': async () => {
    let n = 0;
    await sp.pipeline(fs.createReadStream('in.txt'), async (src) => {
      for await (const c of src) n += c.length;
    });
    return n;
  },
  'fs-read-stream-flows-without-consumer: a pipe after an await': async () => {
    const s = fs.createReadStream('in.txt');
    await null;
    const d = s.pipe(fs.createWriteStream('late.txt'));
    await once(d, 'finish');
    return fs.readFileSync('late.txt', 'utf8');
  },
  'fs-read-stream-flows-without-consumer: timers run during 16 MiB': async () => {
    fs.writeFileSync('big.bin', Buffer.alloc(16 << 20));
    let ticks = 0;
    const t = setInterval(() => ticks++, 0);
    let n = 0;
    for await (const c of fs.createReadStream('big.bin')) n += c.length;
    clearInterval(t);
    return `${n} ${ticks > 0}`;
  },
  'fs-read-stream-flows-without-consumer: queued at create': async () => {
    const l = [];
    const s = fs.createReadStream('in.txt', { highWaterMark: 4 });
    Promise.resolve().then(() => l.push('micro'));
    s.on('open', () => l.push('open')).on('data', (c) => l.push(String(c)));
    await drained();
    return l.join();
  },
  'fs-read-stream-utf16le-surrogate-split': async () => {
    fs.writeFileSync('u16.txt', Buffer.from('A😀B', 'utf16le'));
    const t = await text(fs.createReadStream('u16.txt', { encoding: 'utf16le', highWaterMark: 2 }));
    await sp.pipeline(
      fs.createReadStream('u16.txt', { encoding: 'utf16le', highWaterMark: 2 }),
      fs.createWriteStream('u8.txt'),
    );
    return `${t} ${fs.readFileSync('u8.txt', 'utf8')}`;
  },
  'stream-pipeline-callback-generator-stage': async () => {
    let v = 'no callback';
    stream.pipeline(
      fs.createReadStream('in.txt'),
      async function* (s) {
        for await (const c of s) yield String(c).toUpperCase();
      },
      fs.createWriteStream('up.txt'),
      (e) => {
        v = `${e2s(e)} ${fs.readFileSync('up.txt', 'utf8')}`;
      },
    );
    await drained();
    return v;
  },
};
(async () => {
  for (const [name, run] of Object.entries(ROWS)) {
    let v;
    try {
      v = await run();
    } catch (e) {
      v = `threw ${e.code ?? e.name}: ${e.message}`;
    }
    console.log(`${name} => ${v}`);
  }
})();
