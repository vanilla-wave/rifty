const log = (s) => console.log(s);
const fs = require('node:fs');
fs.writeFileSync('witness.txt', 'before');
process.on('exit', () => log('exit'));
process.nextTick(() => {
  log('t1');
  process.exit(0);
  log('after-exit');
});
process.nextTick(() => {
  log('t2');
  fs.appendFileSync('witness.txt', ',t2');
});
Promise.resolve().then(() => {
  log('p');
  fs.appendFileSync('witness.txt', ',p');
});
