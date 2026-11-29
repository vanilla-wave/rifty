// A promise job queued in an 'exit' listener at a natural exit (Node runs it: `exit,mt`, witness `before,mt`).
const log = (s) => console.log(s);
const fs = require('node:fs');
fs.writeFileSync('witness.txt', 'before');
process.on('exit', () => {
  log('exit');
  Promise.resolve().then(() => {
    log('mt');
    fs.appendFileSync('witness.txt', ',mt');
  });
});
