// Control: the late tick stats an absolute path (Node: the tick never runs).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    log('tick-in-exit');
    require('node:fs').statSync('/');
    log('stat-ok');
  });
});
