// A tick queued in an 'exit' listener that throws (Node: the tick never runs; exit 0).
const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => {
    log('tick-in-exit');
    throw new Error('boom-in-tick');
  });
});
