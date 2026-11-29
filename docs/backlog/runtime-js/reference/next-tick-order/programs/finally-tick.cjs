const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
Promise.resolve()
  .finally(() => {
    log('f');
    process.nextTick(() => log('t'));
  })
  .then(() => log('after'));
Promise.resolve()
  .then(() => log('p1'))
  .then(() => log('p2'))
  .then(() => log('p3'));
