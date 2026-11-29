const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.on('uncaughtException', (_e) => {
  log('ue');
  process.nextTick(() => log('t-ue'));
  Promise.resolve().then(() => log('p-ue'));
});
setTimeout(() => {
  log('A');
  throw new Error('boom');
}, 0);
setTimeout(() => log('B'), 0);
