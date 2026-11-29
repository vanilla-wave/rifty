// Four programs, each in its own child process (`node <file>`); one line: <program>=<its order>.
const { spawn } = require('node:child_process');
const path = require('node:path');
const files = ['top-tick-first.cjs', 'in-promise-job.cjs', 'after-await.cjs', 'timer.cjs'];
(async () => {
  const res = [];
  for (const f of files) {
    res.push(
      await new Promise((ok) => {
        const w = spawn(process.execPath, [path.join(__dirname, f)], {
          stdio: ['ignore', 'pipe', 'inherit'],
        });
        let s = '';
        w.stdout.setEncoding('utf8').on('data', (c) => {
          s += c;
        });
        w.on('close', () => ok(`${f.replace('.cjs', '')}=${s.trim()}`));
      }),
    );
  }
  console.log(res.join(' '));
})();
