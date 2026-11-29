// A tick queued in a promise job queues a promise; an immediate beside it. Node: t,tp,imm.
const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
Promise.resolve().then(() =>
  process.nextTick(() => {
    log('t');
    Promise.resolve().then(() => log('tp'));
  }),
);
setImmediate(() => log('imm'));
