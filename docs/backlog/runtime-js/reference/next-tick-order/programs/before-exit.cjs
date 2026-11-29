const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
let n = 0;
process.on('beforeExit', () => {
  if (n++) return;
  log('be');
  Promise.resolve().then(() => log('pb'));
  process.nextTick(() => log('tb'));
});
