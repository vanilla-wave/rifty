const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const { Readable } = require('node:stream');
(async () => {
  for (let i = 0; i < 12; i++) {
    await null;
    log(`c${i}`);
  }
})();
Readable.from([1, 2])
  .map((x) => {
    log(`m${x}`);
    return x;
  })
  .toArray()
  .then((r) => log(`done${r}`));
