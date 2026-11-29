const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
require('node:fs').stat(__filename, () => {
  log('cb');
  Promise.resolve().then(() => log('p'));
  process.nextTick(() => log('t'));
});
