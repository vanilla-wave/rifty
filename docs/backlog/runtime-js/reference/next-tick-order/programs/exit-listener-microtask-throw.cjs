// Control: a promise job queued in an 'exit' listener throws (Node: the rejection is unhandled at exit).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  Promise.resolve().then(() => {
    log('mt');
    throw new Error('boom-in-mt');
  });
});
