const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.on('exit', () => log('exit'));
process.nextTick(() => {
  log('t1');
  process.exit(0);
});
process.nextTick(() => log('t2'));
Promise.resolve().then(() => log('p'));
