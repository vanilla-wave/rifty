// Costs: 100 000 ticks queued at once; 10 000 awaits each on a tick queued in a promise job; 100 000 bare awaits.
const now = () => performance.now();
const res = [];
(async () => {
  let t = now();
  await new Promise((done) => {
    let n = 0;
    for (let i = 0; i < 1e5; i++)
      process.nextTick(() => {
        if (++n === 1e5) done();
      });
  });
  res.push(`ticks1e5=${(now() - t).toFixed(1)}ms`);
  t = now();
  for (let i = 0; i < 1e4; i++) await new Promise((r) => process.nextTick(r));
  res.push(`awaitTick1e4=${(now() - t).toFixed(1)}ms`);
  t = now();
  for (let i = 0; i < 1e5; i++) await null;
  res.push(`await1e5=${(now() - t).toFixed(1)}ms`);
  console.log(res.join(' '));
})();
