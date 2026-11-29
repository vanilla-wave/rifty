// Control: the late tick's relative stat in try/catch; a caught throw prints ERR.
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    log('tick-in-exit');
    try {
      require('node:fs').statSync('.');
      log('stat-ok');
    } catch (e) {
      log(`ERR ${e.code}`);
    }
  });
});
