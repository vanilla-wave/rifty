const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
Promise.resolve().then(() => log('p'));
queueMicrotask(() => log('q'));
process.nextTick(() => log('t'));
