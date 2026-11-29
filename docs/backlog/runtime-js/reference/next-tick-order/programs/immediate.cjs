const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
setImmediate(() => {
  log('A');
  Promise.resolve().then(() => log('pA'));
  process.nextTick(() => log('tA'));
});
setImmediate(() => {
  log('B');
  Promise.resolve().then(() => log('pB'));
  process.nextTick(() => log('tB'));
});
