// Control: a promise job queued in an 'exit' listener stats a relative path (Node: it runs).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  Promise.resolve().then(() => {
    log('mt');
    require('node:fs').statSync('.');
    log('stat-ok');
  });
});
