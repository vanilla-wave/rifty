// Round 1's row 19: the tick appends to witness.txt (Node: the tick never runs, witness `before`).
const log = (s) => console.log(s);
const fs = require('node:fs');
fs.writeFileSync('witness.txt', 'before');
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    log('tick-in-exit');
    fs.appendFileSync('witness.txt', ',tick');
  });
});
