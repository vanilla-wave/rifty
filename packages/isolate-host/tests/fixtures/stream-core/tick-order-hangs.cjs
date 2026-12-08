// `node tick-order-hangs.cjs <shape>`: plain core streams over which Node calls back and, with rifty's tick
// order, the core never does. Printed when the process has run out of work.
const { Duplex, Readable, Writable, addAbortSignal, pipeline } = require('node:stream');
const promises = require('node:stream/promises');
const e2s = (e) => (e ? (e.code ?? e.message) : String(e));
let said = 'does not settle';
const say = (v) => {
  said = v;
};
const slow = (options) => new Writable({ write: (_c, _e, cb) => setImmediate(cb), ...options });
async function* fails() {
  yield 'z';
  throw new Error('EX');
}
const SHAPES = {
  'a failing generator into a closed writable': () => {
    const w = slow();
    w.end('x');
    w.once('close', async () => {
      await null;
      pipeline(fails, w, (e) => say(`cb ${e2s(e)}`));
    });
  },
  'a failing generator into a finished writable': () => {
    const w = slow({ autoDestroy: false });
    w.end('x');
    w.once('finish', async () => {
      await null;
      pipeline(fails, w, (e) => say(`cb ${e2s(e)}`));
    });
  },
  'promises.pipeline of it into a finished writable, autoDestroy: false': () => {
    const w = slow({ autoDestroy: false });
    w.end('x');
    w.once('finish', async () => {
      await null;
      promises.pipeline(fails, w).then(
        () => say('resolved'),
        (e) => say(`rejects ${e2s(e)}`),
      );
    });
  },
  'inside a promise job: end(cb) after destroy() of a pending write and end(chunk)': async () => {
    // Node calls back only from a promise job: not from the script's synchronous part.
    await null;
    const w = slow({ construct: (cb) => setImmediate(cb) }).on('error', () => {});
    w.write('hello');
    w.destroy();
    await null;
    w.end('E');
    w.end((e) => say(`cb ${e2s(e)}`));
  },
  'for await over wrap() of a Readable.from aborted a few turns ago': async () => {
    const source = addAbortSignal(AbortSignal.abort(), Readable.from(['a'])).on('error', () => {});
    for (let turn = 0; turn < 3; turn++) await null;
    try {
      for await (const _ of new Readable().wrap(source));
      say('ended');
    } catch (e) {
      say(`threw ${e2s(e)}`);
    }
  },
  // The guest's stdout/stderr are this Duplex (`stream-lifecycle.json` `pipelineGen … cleared`).
  'promises.pipeline of a generator into a Duplex whose writable was cleared, a promise turn later':
    async () => {
      const w = new Duplex({ readable: false, emitClose: false, write: (_c, _e, cb) => cb() });
      w.writable = false;
      await null;
      promises
        .pipeline(async function* () {
          yield 'z';
        }, w)
        .then(
          () => say('resolved'),
          (e) => say(`rejects ${e2s(e)}`),
        );
    },
};
const [shape] = process.argv.slice(2);
if (shape === 'list') console.log(JSON.stringify(Object.keys(SHAPES)));
else {
  process.on('exit', () => console.log(said));
  SHAPES[shape]();
}
