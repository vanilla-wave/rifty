// `toWeb` over each subset of the web-stream classes a guest may have set (a polyfill of some of them).
// Node has them all and its `toWeb` uses its own, so there every subset prints the same.
const { Readable, Writable, Duplex } = require('node:stream');
const NAMES = [
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
];
const error = (e) => (e.name === 'NotImplementedError' ? e.feature : `${e.name} ${e.message}`);
let ceiling = false;
try {
  Readable.toWeb(Readable.from(['x']));
} catch {
  ceiling = true;
}
// Just enough of each class for `toWeb`; `strategy` is what the core handed over.
const sizes = [];
const measured = (strategy, chunk) => {
  if (strategy === undefined) return;
  if (strategy.size === undefined) sizes.push(strategy.highWaterMark);
  else sizes.push(`${strategy.highWaterMark}/${strategy.size(chunk)}`);
};
class Strategy {
  constructor({ highWaterMark }) {
    this.highWaterMark = highWaterMark;
  }
}
const OWN = {
  ReadableStream: class {
    constructor(source, strategy) {
      const queue = [];
      let closed = false;
      let wake = () => {};
      const controller = {
        desiredSize: 1,
        enqueue(c) {
          measured(strategy, c);
          queue.push(c);
          wake();
        },
        close() {
          closed = true;
          wake();
        },
        error: () => wake(),
      };
      source?.start?.(controller);
      this.getReader = () => ({
        read: async () => {
          for (;;) {
            if (queue.length) return { done: false, value: queue.shift() };
            if (closed) return { done: true, value: undefined };
            const woken = new Promise((r) => {
              wake = r;
            });
            source?.pull?.(controller);
            if (!queue.length && !closed) await woken;
          }
        },
      });
    }
  },
  WritableStream: class {
    constructor(sink = {}) {
      sink.start?.({ error() {}, signal: undefined });
      this.getWriter = () => ({
        write: async (c) => sink.write?.(c),
        close: async () => sink.close?.(),
      });
    }
  },
  TransformStream: class {},
  ByteLengthQueuingStrategy: class extends Strategy {
    size(chunk) {
      return chunk.byteLength;
    }
  },
  CountQueuingStrategy: class extends Strategy {
    size() {
      return 1;
    }
  },
};
const take = async (web) => {
  const reader = web.getReader();
  const got = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return got.join();
    got.push(typeof value === 'string' ? value : Buffer.from(value).toString());
  }
};
const bytes = () =>
  new Readable({
    read() {
      this.push(Buffer.from('ab'));
      this.push(null);
    },
  });
const sink = (wrote) =>
  new Writable({
    write(c, _e, cb) {
      wrote.push(String(c));
      cb();
    },
  });
const put = async (web, wrote) => {
  const writer = web.getWriter();
  await writer.write('q');
  await writer.close();
  return wrote.join();
};
const OPS = {
  'Readable.toWeb bytes': () => take(Readable.toWeb(bytes())),
  'Readable.toWeb objects': () => take(Readable.toWeb(Readable.from(['a', 'b']))),
  'Writable.toWeb': () => {
    const wrote = [];
    return put(Writable.toWeb(sink(wrote)), wrote);
  },
  'Writable.toWeb objects': () => {
    const wrote = [];
    const s = sink(wrote);
    return put(
      Writable.toWeb(Object.assign(new Writable({ objectMode: true, write: s._write }), {})),
      wrote,
    );
  },
  'Duplex.toWeb': async () => {
    const { readable, writable } = Duplex.toWeb(
      new Duplex({
        read() {
          this.push(Buffer.from('d'));
          this.push(null);
        },
        write(_c, _e, cb) {
          cb();
        },
      }),
    );
    const { value } = await readable.getReader().read();
    return `${Buffer.from(value)},${typeof writable.getWriter}`;
  },
};
(async () => {
  const absent = Object.fromEntries(NAMES.map((n) => [n, globalThis[n]]));
  for (let set = 0; set < 32; set++) {
    const names = NAMES.filter((_, i) => set & (1 << i));
    if (ceiling) for (const n of NAMES) globalThis[n] = names.includes(n) ? OWN[n] : absent[n];
    for (const [op, run] of Object.entries(OPS)) {
      let line;
      try {
        line = await run();
      } catch (e) {
        line = `ceiling ${error(e)}`;
      }
      console.log(`${op} {${names.join()}} => ${line}`);
    }
  }
  // A strategy the guest did not set has the sizes of the ones it did.
  if (ceiling) process.stderr.write(`sizes ${[...new Set(sizes)].join()}\n`);
})();
