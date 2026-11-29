const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
setTimeout(() => {
  log('A');
  process.nextTick(() => log('tA'));
  Promise.resolve().then(() => log('pA'));
}, 0);
setTimeout(() => {
  log('B');
  process.nextTick(() => log('tB'));
  Promise.resolve().then(() => log('pB'));
}, 0);
