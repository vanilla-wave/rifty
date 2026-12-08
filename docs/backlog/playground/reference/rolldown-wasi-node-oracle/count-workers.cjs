// Oracle instrumentation: counts worker_threads Workers created in the vite process and records which rolldown binding loaded.
const wt = require('node:worker_threads');
let created = 0;
const Original = wt.Worker;
wt.Worker = class CountedWorker extends Original {
  constructor(...args) {
    super(...args);
    created += 1;
  }
};
require('node:module').syncBuiltinESMExports();
process.on('exit', () => {
  const loaded = Object.keys(require.cache).filter((k) =>
    /rolldown-binding|binding-wasm32-wasi|binding-linux/u.test(k),
  );
  process.stderr.write(`\n@@WORKERS=${created} BINDING=${JSON.stringify(loaded)}@@\n`);
});
