const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
process.on('unhandledRejection', (e) => {
  log(`ur:${e.message}`);
  process.nextTick(() => log('tu'));
  Promise.resolve().then(() => log('pu'));
});
Promise.reject(new Error('x'));
process.nextTick(() => log('t'));
Promise.resolve().then(() => log('p'));
setImmediate(() => log('imm'));
