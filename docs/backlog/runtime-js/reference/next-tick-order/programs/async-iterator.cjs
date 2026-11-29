const out = [];
const log = (s) => out.push(s);
process.on('exit', () => console.log(out.join(',')));
async function* gen() {
  yield 'a';
  yield 'b';
}
(async () => {
  for await (const v of gen()) {
    log(`it${v}`);
    process.nextTick(() => log(`tick${v}`));
    Promise.resolve().then(() => log(`p${v}`));
  }
  log('end');
})();
