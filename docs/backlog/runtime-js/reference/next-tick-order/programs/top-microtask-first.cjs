const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
queueMicrotask(() => log('q'));
(async () => {
  await null;
  log('a');
})();
process.nextTick(() => log('t'));
