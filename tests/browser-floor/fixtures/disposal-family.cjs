// Same probe on Node 24 and through the guest CJS loader, before any third-party polyfill.
module.exports = function disposalFamily(path) {
  const fs = require('node:fs');
  const { EventEmitter, on } = require('node:events');
  const { PassThrough, Readable, Writable } = require('node:stream');
  const input = new PassThrough();
  const rl = require('node:readline').createInterface({ input });
  const dir = fs.opendirSync(path);
  const events = on(new EventEmitter(), 'ev');
  const web = new ReadableStream();
  const readable = new Readable({ read() {} });
  const writable = new Writable({
    write(_chunk, _encoding, cb) {
      cb();
    },
  });
  const asyncKey = (x) => typeof x?.[Symbol.asyncDispose];
  const iterator = (x) => asyncKey(x[Symbol.asyncIterator]?.());
  let watch;
  try {
    watch = asyncKey(fs.promises.watch(path));
  } catch (error) {
    watch = error.name;
  }
  const result = {
    stack: typeof DisposableStack,
    asyncStack: typeof AsyncDisposableStack,
    suppressed: typeof SuppressedError,
    iterator: typeof [][Symbol.iterator]()[Symbol.dispose],
    asyncIterator: asyncKey((async function* () {})()),
    events: asyncKey(events),
    dir: typeof dir[Symbol.dispose],
    dirAsync: asyncKey(dir),
    dirIterator: iterator(dir),
    interval: asyncKey(require('node:timers/promises').setInterval(100)),
    webIterator: iterator(web),
    readable: asyncKey(readable),
    writable: asyncKey(writable),
    streamIterator: iterator(readable),
    readlineIterator: iterator(rl),
    watch,
  };
  events.return();
  dir.closeSync();
  rl.close();
  return result;
};
