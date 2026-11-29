const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
(async () => {
  await null;
  log('a1');
  process.nextTick(() => log('t'));
  await null;
  log('a2');
  await null;
  log('a3');
})();
