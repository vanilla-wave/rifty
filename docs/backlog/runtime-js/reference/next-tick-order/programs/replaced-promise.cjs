const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
const P = Promise;
globalThis.Promise = function Fake() {
  throw new Error('fake');
};
process.nextTick(() => log('t'));
P.resolve().then(() => log('p'));
(async () => {
  await null;
  log('a');
})();
