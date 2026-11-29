// Four programs, each in its own worker_threads Worker; one line: <program>=<its order>.
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const files = ['top-tick-first.cjs', 'in-promise-job.cjs', 'after-await.cjs', 'timer.cjs'];
(async () => {
  const res = [];
  for (const f of files) {
    res.push(
      await new Promise((ok) => {
        const w = new Worker(path.join(__dirname, f), { stdout: true });
        let s = '';
        w.stdout.setEncoding('utf8').on('data', (c) => {
          s += c;
        });
        w.on('exit', () => ok(`${f.replace('.cjs', '')}=${s.trim()}`));
      }),
    );
  }
  console.log(res.join(' '));
})();
