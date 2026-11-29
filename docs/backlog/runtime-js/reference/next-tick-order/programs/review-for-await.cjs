const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const { Readable } = require('node:stream');
(async () => {
  for await (const v of Readable.from(['a', 'b'])) {
    log(`it${v}`);
    process.nextTick(() => log(`tick${v}A`));
    Promise.resolve().then(() => log(`p${v}A`));
  }
  log('end');
})();
