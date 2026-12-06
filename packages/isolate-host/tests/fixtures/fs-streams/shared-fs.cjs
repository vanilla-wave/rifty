// `node shared-fs.cjs <turns>`: what the streams reach of the shared `fs` by descriptor and of `cp`.
// `<row> => <value>`.
const fs = require('node:fs');
const { Readable, pipeline } = require('node:stream');
const turns = Number(process.argv[2] ?? 0);
const drained = () =>
  new Promise((done) => {
    let left = turns;
    const turn = () => (left-- > 0 ? setImmediate(turn) : done());
    if (turns > 0) turn();
    else process.once('beforeExit', () => setImmediate(done));
  });
const EVENTS = ['finish', 'error', 'close'];
const ended = async (ws, f) => {
  const log = [];
  for (const n of EVENTS)
    ws.on(n, (a) => log.push(n === 'error' ? `error ${a.code ?? a.message}` : n));
  await drained();
  return `${log} bytes=${ws.bytesWritten} ${JSON.stringify(fs.readFileSync(f, 'latin1'))}`;
};
let n = 0;
const file = (seed) => {
  const f = `s${n++}`;
  if (seed !== undefined) fs.writeFileSync(f, seed);
  return f;
};
const short = (max) => (fd, b, at, size, position, cb) =>
  fs.write(fd, b, at, Math.min(size, max), position, cb);
const ROWS = {
  'writeSync of nothing past the end': () => {
    const f = file('abc');
    const fd = fs.openSync(f, 'r+');
    const v = [fs.writeSync(fd, Buffer.alloc(0), 0, 0, 10), fs.writeSync(fd, '', 10)];
    fs.closeSync(fd);
    return `${v} ${fs.statSync(f).size}`;
  },
  'an empty chunk past the end, by pipeline': async () => {
    const f = file('abc');
    let v = 'no callback';
    pipeline(Readable.from(['']), fs.createWriteStream(f, { flags: 'r+', start: 100 }), (e) => {
      v = `${e} ${fs.statSync(f).size}`;
    });
    await drained();
    return v;
  },
  'an empty chunk at a start': () => {
    const f = file();
    const ws = fs.createWriteStream(f, { start: 10 });
    ws.write('');
    ws.end();
    return ended(ws, f);
  },
  'a batch of empty chunks at a start': () => {
    const f = file();
    const ws = fs.createWriteStream(f, { start: 10 });
    ws.cork();
    ws.write('');
    ws.write('');
    ws.uncork();
    ws.end();
    return ended(ws, f);
  },
  'an empty chunk after a truncate': async () => {
    const f = file();
    const ws = fs.createWriteStream(f);
    ws.write('abcdef');
    await drained();
    fs.truncateSync(f);
    ws.write('');
    ws.end();
    return ended(ws, f);
  },
  'a custom fs.write that is short': () => {
    const f = file();
    const own = { open: fs.open, close: fs.close, write: short(4) };
    const ws = fs.createWriteStream(f, { fs: own });
    ws.end('hello world!');
    return ended(ws, f);
  },
  'a custom fs.write that is short, at a start': () => {
    const f = file('....................');
    const own = { open: fs.open, close: fs.close, write: short(4) };
    const ws = fs.createWriteStream(f, { fs: own, start: 2, flags: 'r+' });
    ws.end('hello world!');
    return ended(ws, f);
  },
  'fs.write replaced by a short one': async () => {
    const f = file();
    const real = fs.write;
    fs.write = (fd, b, at, size, position, cb) => real(fd, b, at, Math.min(size, 4), position, cb);
    const ws = fs.createWriteStream(f);
    ws.end('hello world!');
    const v = await ended(ws, f);
    fs.write = real;
    return v;
  },
  'a positional write on an appending fd, then its position': async () => {
    const f = file('old');
    const fd = fs.openSync(f, 'a+');
    fs.readSync(fd, Buffer.alloc(2), 0, 2, null);
    const ws = fs.createWriteStream(null, { fd, start: 1, autoClose: false });
    ws.end('XY');
    const log = await ended(ws, f);
    const b = Buffer.alloc(9);
    const rest = b.toString('latin1', 0, fs.readSync(fd, b, 0, 9, null));
    fs.closeSync(fd);
    return `${log} ${rest}`;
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
