const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const qm = globalThis.queueMicrotask;
globalThis.queueMicrotask = (fn) => {
  log('guest-qm');
  qm(fn);
};
process.nextTick(() => log('t'));
Promise.resolve().then(() => log('p'));
