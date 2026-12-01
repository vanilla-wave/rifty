// rifty's own modules over the core a guest reaches: a normal and an error or destroy row each.
const { Readable, PassThrough, Writable } = require('node:stream');
const consumers = require('node:stream/consumers');
const readline = require('node:readline');
const events = require('node:events');
const e2s = (e) => (e ? `${e.name}|${e.code}|${e.message}` : String(e));
const failing = () =>
  Readable.from(
    (function* () {
      yield 'a';
      throw new Error('mid');
    })(),
  );
const rows = [];
const row = (n, f) => rows.push([n, f]);
for (const kind of ['text', 'json', 'buffer', 'arrayBuffer']) {
  row(`consumers.${kind}`, async () => {
    const v = await consumers[kind](Readable.from([Buffer.from('[1,'), Buffer.from('"é"]')]));
    return `${v.constructor.name} ${v.byteLength ?? JSON.stringify(v)}`;
  });
  row(`consumers.${kind} of a failing stream`, () => consumers[kind](failing()));
  row(`consumers.${kind} of a destroyed stream`, () => {
    const r = new PassThrough();
    setTimeout(() => r.destroy(new Error('gone')), 2);
    return consumers[kind](r);
  });
}
row('readline over a Readable', () => {
  const rl = readline.createInterface({ input: Readable.from(['a\nb', '\nc']) });
  const got = [];
  rl.on('line', (l) => got.push(l));
  return new Promise((done) => rl.on('close', () => done(got.join())));
});
row('events.once of a stream', async () => {
  const p = new PassThrough();
  p.end('x');
  return String((await events.once(p, 'data'))[0]);
});
row('events.once of a failing stream', () => {
  const p = new PassThrough();
  process.nextTick(() => p.destroy(new Error('early')));
  return events.once(p, 'data');
});
row('events.on of a stream', async () => {
  const p = new PassThrough();
  const ac = new AbortController();
  p.write('1');
  setTimeout(() => p.write('2'), 1);
  const got = [];
  try {
    for await (const [c] of events.on(p, 'data', { signal: ac.signal })) {
      got.push(String(c));
      if (got.length === 2) ac.abort();
    }
  } catch (e) {
    got.push(e.name);
  }
  return got.join();
});
row('console.Console over a Writable', () => {
  const got = [];
  const { Console } = require('node:console');
  const out = new Writable({
    write(c, _e, cb) {
      got.push(String(c));
      cb();
    },
  });
  new Console(out).log('x %d', 1);
  return got.join();
});
row(
  'a Readable into process.stdout',
  () =>
    new Promise((done) => {
      const r = Readable.from(['piped\n']);
      r.on('end', () => setTimeout(() => done('end'), 1));
      r.pipe(process.stdout, { end: false });
    }),
);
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
