const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
Promise.resolve().then(() => {
  log('p1');
  Promise.resolve().then(() => log('p2'));
  process.nextTick(() => log('t'));
});
