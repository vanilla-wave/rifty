const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.nextTick(() => {
  log('t1');
  Promise.resolve().then(() => {
    log('p1');
    process.nextTick(() => {
      log('t2');
      Promise.resolve().then(() => log('p2'));
    });
    Promise.resolve().then(() => log('p1b'));
  });
});
Promise.resolve().then(() => log('p0'));
