// No 'uncaughtException' listener: Node dies at the tick; the earlier `then` never runs.
Promise.resolve().then(() => console.log('then-ran'));
process.nextTick(() => {
  throw new Error('boom');
});
