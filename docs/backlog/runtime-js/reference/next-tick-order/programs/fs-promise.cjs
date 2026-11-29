const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
require('node:fs')
  .promises.stat(__filename)
  .then(() => {
    log('cb');
    process.nextTick(() => log('t'));
    Promise.resolve().then(() => log('p'));
  });
