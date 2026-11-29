const log = (s) => console.log(s);
process.on('exit', () => {
  log('exit');
  process.nextTick(() => log('tick-in-exit'));
});
