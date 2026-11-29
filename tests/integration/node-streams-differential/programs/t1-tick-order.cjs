// process.nextTick order against promise jobs around the stream core (review of PR #471 round 2):
// stream work beside a chain of promise jobs, ticks queued from a `for await` body and from a
// microtask, and the main module's tick/finish/promise order. Each row is its own process
// (`--list`, `--only=<name>`): the main-module row runs before anything else is queued.
const { Readable, Writable, PassThrough } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const L = [];
const log = (s) => L.push(s);
/** `n` promise jobs, one per `await`, labelled c0…c(n-1). */
async function chain(n) {
  for (let i = 0; i < n; i++) {
    await null;
    log(`c${i}`);
  }
}
const sink = () =>
  new Writable({
    write(c, _e, cb) {
      log(`got ${c}`);
      cb();
    },
  });
const rows = [
  [
    'Readable.map().toArray() beside 12 promise jobs',
    () => {
      chain(12);
      Readable.from([1, 2])
        .map((x) => {
          log(`m${x}`);
          return x;
        })
        .toArray()
        .then((r) => log(`done${r.join()}`));
    },
  ],
  [
    'stream/promises.pipeline beside 12 promise jobs',
    () => {
      chain(12);
      pipeline(Readable.from(['x']), sink()).then(() => log('done'));
    },
  ],
  [
    'ticks and promise jobs queued in a for await body',
    () =>
      (async () => {
        for await (const c of Readable.from(['a', 'b'])) {
          log(`it${c}`);
          process.nextTick(() => log(`tickA${c}`));
          Promise.resolve().then(() => log(`pA${c}`));
        }
        log('loop end');
      })(),
  ],
  [
    'a tick queued from a microtask, beside a promise job and a stream end',
    () => {
      Promise.resolve().then(() => {
        process.nextTick(() => log('tick'));
        Promise.resolve().then(() => log('p'));
        const s = new PassThrough();
        s.on('end', () => log('end'));
        s.resume();
        s.end('x');
        log('m');
      });
    },
  ],
  [
    'main module: tick, finish, promise',
    () => {
      process.nextTick(() => log('tick'));
      const w = sink();
      w.on('finish', () => log('finish'));
      w.end('y');
      Promise.resolve().then(() => log('promise'));
    },
  ],
];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
if (process.argv.includes('--list')) for (const [name] of rows) console.log(name);
else
  for (const [name, fn] of rows) {
    if (only !== undefined && name !== only) continue;
    fn();
    setTimeout(() => console.log(`${name} => ${L.join(',')}`), 50);
  }
