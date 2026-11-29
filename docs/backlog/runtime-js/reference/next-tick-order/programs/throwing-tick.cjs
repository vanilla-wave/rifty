const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.on('uncaughtException', (e) => log(`ue:${e.message}`));
process.nextTick(() => {
  log('t1');
  throw new Error('boom');
});
process.nextTick(() => log('t2'));
Promise.resolve().then(() => log('p'));
setTimeout(() => log('timer'), 0);
