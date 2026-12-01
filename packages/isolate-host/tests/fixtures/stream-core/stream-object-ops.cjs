// `node stream-object-ops.cjs <op> <object>`: one operation of `node:stream` over one object that is a
// stream in Node and none of the core's in the isolate guest (`stream-objects.cjs`, «other»).
// Prints the outcome through the fd, so an operation over stdout hides no line.
const fs = require('node:fs');
const crypto = require('node:crypto');
const stream = require('node:stream');
const { compose, Duplex, Readable, Writable, PassThrough, finished, pipeline, addAbortSignal } =
  stream;
const [op, name] = process.argv.slice(2);
fs.writeFileSync('rs.txt', 'hello');
const OBJECTS = {
  'process.stdout': () => process.stdout,
  'process.stderr': () => process.stderr,
  'process.stdin': () => process.stdin,
  'fs.WriteStream': () => fs.createWriteStream('ws.txt'),
  'fs.ReadStream': () => fs.createReadStream('rs.txt'),
  'crypto.Hash': () => crypto.createHash('sha256'),
  'crypto.Hmac': () => crypto.createHmac('sha256', 'k'),
};
const e2s = (e) => (e ? (e.code ?? (e.feature ? `${e.name} ${e.feature}` : e.name)) : String(e));
const L = [];
const UNSETTLED = 'does not settle';
const say = (v) => fs.writeSync(1, `${op} ${name} => ${v}\n`);
process.on('uncaughtException', (e) => L.push(`uncaught ${e2s(e)}`));
const heard = (d) => {
  d.on('error', (e) => L.push(`error ${e2s(e)}`));
  return d;
};
const read = async (d) => {
  let out = '';
  for await (const c of heard(d)) out += Buffer.from(c).toString('latin1').slice(0, 5);
  return `ended ${JSON.stringify(out)}`;
};
const cb = (f) => new Promise((done) => f((...a) => done(`cb ${e2s(a[0])}`)));
const shape = (d, o) =>
  `same=${d === o} readable=${d.readable} writable=${d.writable} ${d.readableEnded}/${d.writableEnded}`;
const sink = () => new PassThrough().resume();
const OPS = {
  predicates: (o) =>
    [stream.isReadable(o), stream.isWritable(o), stream.isDisturbed(o), stream.isErrored(o)].join(),
  finished: (o) => cb((f) => finished(o, f)),
  finishedOnFinish: (o) =>
    cb((f) => {
      finished(o, f);
      o.emit('finish');
    }),
  pipelineInto: (o) => cb((f) => pipeline(Readable.from(['P']), o, f)),
  pipelineFrom: (o) => cb((f) => pipeline(o, sink(), f)),
  pipeInto: (o) => {
    const s = Readable.from(['p']);
    s.pipe(o, { end: false });
    return new Promise((done) => s.on('end', () => setTimeout(done, 20, 'source ended')));
  },
  pipeFrom: (o) => {
    const s = sink();
    o.pipe(s);
    return new Promise((done) => s.on('finish', () => done('sink finished')));
  },
  addAbortSignal: (o) => {
    const ac = new AbortController();
    o.on?.('error', (e) => L.push(`error ${e2s(e)}`));
    o.on?.('close', () => L.push('close'));
    const same = addAbortSignal(ac.signal, o) === o;
    ac.abort();
    return new Promise((done) => setTimeout(done, 40, `same=${same}`));
  },
  writableToWeb: (o) => Object.prototype.toString.call(Writable.toWeb(o)),
  readableToWeb: (o) => Object.prototype.toString.call(Readable.toWeb(o)),
  compose: (o) => shape(heard(compose(o)), o),
  composeRead: (o) => read(compose(o)),
  composeWrite: (o) => cb((f) => heard(compose(o)).write('W', f)),
  composeEnd: (o) => {
    const d = heard(compose(o));
    return d === o ? 'same' : cb((f) => d.end('E', f));
  },
  composeFinished: (o) => cb((f) => finished(heard(compose(o)), f)),
  composeInto: (o) => shape(heard(compose(new PassThrough(), o)), o),
  composeIntoEnd: (o) => cb((f) => heard(compose(new PassThrough(), o)).end('T', f)),
  composeOutOf: (o) => read(compose(o, new PassThrough())),
  from: (o) => shape(heard(Duplex.from(o)), o),
  fromRead: (o) => read(Duplex.from(o)),
  fromEnd: (o) => {
    const d = heard(Duplex.from(o));
    return d === o ? 'same' : cb((f) => d.end('F', f));
  },
  pairWritable: (o) =>
    shape(heard(Duplex.from({ readable: Readable.from(['x']), writable: o })), o),
  pairWrite: (o) =>
    cb((f) => heard(Duplex.from({ readable: Readable.from(['x']), writable: o })).write('D', f)),
  pairRead: (o) => read(Duplex.from({ readable: o, writable: new PassThrough() })),
  forAwait: (o) => read(o),
  readableFrom: (o) => read(Readable.from(o)),
};
if (op === 'list') console.log(JSON.stringify([Object.keys(OPS), Object.keys(OBJECTS)]));
else
  (async () => {
    let v;
    try {
      v = await Promise.race([
        OPS[op](OBJECTS[name]()),
        new Promise((done) => setTimeout(done, 1500, UNSETTLED)),
      ]);
    } catch (e) {
      v = `threw ${e2s(e)}`;
    }
    await new Promise((done) => setTimeout(done, 40));
    // Loud: by default the uncaught throw ends the process; only a program with a handler waits on.
    if (v === UNSETTLED && L.some((l) => l.startsWith('uncaught ')))
      v = 'throws uncaught, unsettled';
    const file = fs.existsSync('ws.txt')
      ? ` file=${JSON.stringify(fs.readFileSync('ws.txt', 'utf8'))}`
      : '';
    say(`${v}${L.length > 0 ? ` [${L.join('; ')}]` : ''}${file}`);
    process.exit(0);
  })();
