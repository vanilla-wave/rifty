const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
queueMicrotask(() => {
  log('q1');
  process.nextTick(() => log('t'));
  queueMicrotask(() => {
    log('q2');
    queueMicrotask(() => log('q3'));
  });
});
