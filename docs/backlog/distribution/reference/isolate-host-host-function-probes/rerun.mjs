// Probe (goal isolate-host-guest-calls-host-functions): a lost worker's call reruns from the guest's first line (ADR-0563 §6) — what a side effect done before the loss would see.
import { readFileSync, readdirSync } from 'node:fs';
const { runCode, createSandbox } = await import(process.argv[2]);
const children = () =>
  readdirSync('/proc')
    .filter((d) => /^\d+$/.test(d))
    .filter((pid) => {
      try {
        return (
          readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1] ===
          String(process.pid)
        );
      } catch {
        return false;
      }
    });
const killAll = () => {
  const k = children();
  for (const pid of k) process.kill(Number(pid), 'SIGKILL');
  return k.length;
};
const guest = `console.log('attempt started at', Date.now()); const t = Date.now(); while (Date.now() - t < 1500) {} console.log('done')`;

const t0 = Date.now();
const p = runCode(guest, { timeoutMs: 20_000 });
await new Promise((r) => setTimeout(r, 700));
const killedAt = Date.now();
console.log('runCode: killed', killAll(), 'worker(s) at +', killedAt - t0, 'ms');
const r = await p;
const started = Number(/attempt started at (\d+)/.exec(r.stdout)?.[1]);
console.log(
  'runCode result: exitCode',
  r.exitCode,
  '| "attempt started" lines:',
  r.stdout.match(/attempt started/g)?.length,
  '| that attempt started',
  started >= killedAt ? 'AFTER the kill (a rerun from line 1)' : 'before the kill',
  `(+${started - t0} ms)`,
  '| total',
  Date.now() - t0,
  'ms',
);

const sb = await createSandbox();
await sb.writeFile(
  '/workspace/main.js',
  new TextEncoder().encode(
    `require('fs').appendFileSync('log.txt', 'attempt ' + Date.now() + '\\n'); ${guest}`,
  ),
);
const t1 = Date.now();
const e = sb.exec('main.js', { timeoutMs: 20_000 });
await new Promise((r) => setTimeout(r, 700));
const k2 = Date.now();
console.log('exec: killed', killAll(), 'worker(s) at +', k2 - t1, 'ms');
const er = await e;
console.log(
  'exec result: exitCode',
  er.exitCode,
  er.stateRefused ?? '',
  '| log.txt:',
  JSON.stringify(new TextDecoder().decode(await sb.readFile('/workspace/log.txt'))),
  '| rerun started after the kill:',
  Number(
    /attempt (\d+)/.exec(new TextDecoder().decode(await sb.readFile('/workspace/log.txt')))[1],
  ) >= k2,
);
await sb.destroy();
