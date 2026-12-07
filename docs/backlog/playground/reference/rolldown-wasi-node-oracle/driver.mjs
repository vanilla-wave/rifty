// #565 Node oracle: serial `vite build`s with rolldown's WASI binding forced; stops on the first trap/hang/unexpected outcome.
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
const dir = process.argv[2];
const total = Number(process.argv[3]);
const log = `${dir}/../oracle-results.ndjson`;
const cpu =
  /model name\s*:\s*(.*)/u.exec(readFileSync('/proc/cpuinfo', 'utf8'))?.[1] ?? cpus()[0]?.model;
console.log(`CPU ${cpu} x${cpus().length} node ${process.version}`);
writeFileSync(log, '');
const counts = { builds: 0, normal: 0, fault: 0 };
for (let i = 0; i < total; i += 1) {
  const kind = i % 3 === 2 ? 'fault' : 'normal';
  copyFileSync(`${dir}/../vite.config.${kind}.js`, `${dir}/vite.config.js`);
  const start = Date.now();
  const run = spawnSync(
    process.execPath,
    ['--require', `${dir}/../count-workers.cjs`, 'node_modules/vite/bin/vite.js', 'build'],
    {
      cwd: dir,
      env: { ...process.env, NAPI_RS_FORCE_WASI: 'error', NO_COLOR: '1' },
      encoding: 'utf8',
      timeout: 120_000,
      killSignal: 'SIGKILL',
    },
  );
  const ms = Date.now() - start;
  const out = `${run.stdout}${run.stderr}`;
  const workers = /@@WORKERS=(\d+) BINDING=(.*)@@/u.exec(out);
  const trap = /RuntimeError|unreachable|panicked|sent an error|thread_crashed/u.test(out);
  const expected =
    run.status === 1 &&
    out.includes('[UNRESOLVED_IMPORT]') &&
    (kind === 'normal' || out.includes('BUILD_REJECTION_BEFORE_WORKER_FAULT:'));
  const hung = run.error?.code === 'ETIMEDOUT' || run.signal === 'SIGKILL';
  const row = {
    i,
    kind,
    status: run.status,
    signal: run.signal,
    ms,
    workers: workers ? Number(workers[1]) : null,
    binding: workers ? JSON.parse(workers[2]) : null,
    trap,
    expected,
    hung,
  };
  counts.builds += 1;
  counts[kind] += 1;
  if (i < 3 || trap || hung || !expected) row.out = out;
  appendFileSync(log, `${JSON.stringify(row)}\n`);
  if (trap || hung || !expected) {
    console.log(`STOP at build ${i}: ${JSON.stringify({ ...row, out: undefined })}`);
    console.log(
      `----- full stdout -----\n${run.stdout}\n----- full stderr -----\n${run.stderr}\n----- end -----`,
    );
    break;
  }
  if (i % 50 === 0)
    console.log(
      `progress ${i} ms=${ms} workers=${row.workers} binding=${row.binding?.[0]?.split('node_modules/').at(-1)}`,
    );
}
console.log(`DONE ${JSON.stringify(counts)}`);
