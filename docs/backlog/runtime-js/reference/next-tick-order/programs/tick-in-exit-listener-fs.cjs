// A tick queued in an 'exit' listener that touches fs (Node: the tick never runs).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    log('tick-in-exit');
    require('node:fs').statSync('.');
    log('stat-ok');
  });
});
