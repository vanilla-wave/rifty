const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const { Readable, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
(async () => {
  for (let i = 0; i < 12; i++) {
    await null;
    log(`c${i}`);
  }
})();
pipeline(
  Readable.from(['x']),
  new Writable({
    write(_c, _e, cb) {
      log('got');
      cb();
    },
  }),
).then(() => log('done'));
