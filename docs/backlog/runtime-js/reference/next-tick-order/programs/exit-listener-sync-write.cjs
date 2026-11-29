// Control: an 'exit' listener appends synchronously (Node: witness before,sync).
const log = (s) => console.log(s);
const fs = require('node:fs');
fs.writeFileSync('witness.txt', 'before');
process.on('exit', () => {
  log('exit');
  fs.appendFileSync('witness.txt', ',sync');
});
