// Web streams are a ceiling of the guest; `toWeb` works over a guest's own classes, as before the
// core (Node's `toWeb` gives its own, so the program prints values only).
const { Readable, Writable, Duplex } = require('node:stream');
const first = [];
for (const f of [() => Readable.toWeb(Readable.from(['x'])), () => Writable.toWeb(new Writable())])
  try {
    f();
    first.push('ok');
  } catch (e) {
    first.push(e.name === 'NotImplementedError' ? 'ceiling' : e.message);
  }
if (first[0] === 'ceiling') {
  // Just enough of each class for `toWeb`.
  class Strategy {
    constructor({ highWaterMark }) {
      this.highWaterMark = highWaterMark;
    }
  }
  globalThis.CountQueuingStrategy = globalThis.ByteLengthQueuingStrategy = Strategy;
  globalThis.ReadableStream = class {
    constructor(source = {}) {
      const queue = [];
      let closed = false;
      let wake = () => {};
      const controller = {
        desiredSize: 1,
        enqueue(c) {
          queue.push(c);
          wake();
        },
        close() {
          closed = true;
          wake();
        },
        error: () => wake(),
      };
      source.start?.(controller);
      this.getReader = () => ({
        read: async () => {
          for (;;) {
            if (queue.length) return { done: false, value: queue.shift() };
            if (closed) return { done: true, value: undefined };
            const woken = new Promise((r) => {
              wake = r;
            });
            source.pull?.(controller);
            if (!queue.length && !closed) await woken;
          }
        },
      });
    }
  };
  globalThis.WritableStream = class {
    constructor(sink = {}) {
      sink.start?.({ error() {}, signal: undefined });
      this.getWriter = () => ({
        write: async (c) => sink.write?.(c),
        close: async () => sink.close?.(),
      });
    }
  };
}
(async () => {
  const reader = Readable.toWeb(Readable.from(['a', 'b'])).getReader();
  const got = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got.push(String(value));
  }
  console.log('Readable.toWeb', got.join());
  const wrote = [];
  const writer = Writable.toWeb(
    new Writable({
      write(c, _e, cb) {
        wrote.push(String(c));
        cb();
      },
    }),
  ).getWriter();
  await writer.write('q');
  await writer.close();
  console.log('Writable.toWeb', wrote.join());
  const pair = Duplex.toWeb(
    new Duplex({
      read() {},
      write(_c, _e, cb) {
        cb();
      },
    }),
  );
  console.log('Duplex.toWeb', typeof pair.readable.getReader, typeof pair.writable.getWriter);
})();
