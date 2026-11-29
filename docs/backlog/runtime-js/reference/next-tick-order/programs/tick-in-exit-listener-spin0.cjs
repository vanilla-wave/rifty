// Control: the late tick spins 0 ms, then logs (does the tick get cut off?).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    const t = performance.now();
    while (performance.now() - t < 0);
    log('after-spin');
  });
});
