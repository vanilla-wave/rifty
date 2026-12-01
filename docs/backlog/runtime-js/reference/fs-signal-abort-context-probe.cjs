// `abort()` in a `setImmediate` queued right after the call, by the context the call is made from.
// Run: node fs-signal-abort-context-probe.cjs [runs=300] — in a temporary directory, sequential.
const fs = require('node:fs');
const runs = Number(process.argv[2] || 300);
process.chdir(fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'abort-ctx-')));
const contexts = {
  timer: (run) => setTimeout(run, 1),
  immediate: (run) => setImmediate(run),
  'fs.stat callback': (run) => fs.stat('.', run),
};
const calls = {
  writeFile: (signal, done) => fs.writeFile('f', 'new', { signal }, done),
  'promises.writeFile': (signal, done) =>
    fs.promises.writeFile('f', 'new', { signal }).then(() => done(null), done),
  readFile: (signal, done) => fs.readFile('r', { signal }, done),
  'promises.readFile': (signal, done) =>
    fs.promises.readFile('r', { signal }).then(() => done(null), done),
};
const one = (context, call) =>
  new Promise((resolve) =>
    context(() => {
      fs.writeFileSync('f', 'old');
      const ac = new AbortController();
      call(ac.signal, (e) => resolve(e ? e.code : 'ok'));
      setImmediate(() => ac.abort());
    }),
  );
(async () => {
  fs.writeFileSync('r', 'data');
  console.log(
    process.version,
    'runs',
    runs,
    'load',
    require('node:os')
      .loadavg()
      .map((n) => n.toFixed(1))
      .join(' '),
  );
  for (const [cn, context] of Object.entries(contexts))
    for (const [name, call] of Object.entries(calls)) {
      const seen = {};
      for (let i = 0; i < runs; i++) {
        const r = await one(context, call);
        seen[r] = (seen[r] || 0) + 1;
      }
      console.log(`${cn} | ${name} | ${JSON.stringify(seen)}`);
    }
})();
