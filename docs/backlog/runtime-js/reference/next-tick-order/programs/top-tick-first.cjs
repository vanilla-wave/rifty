const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.nextTick(() => log('t'));
Promise.resolve().then(() => log('p'));
