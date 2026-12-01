// R1 (PR #504 review, round 2): neighbour at 16 MiB + exec with big args over a 30 MiB state near its ceiling. node r1probe.mjs <pkg> <rounds> <args MiB> <limit>
import { join } from 'node:path';
const [pkg, R, M, limit] = process.argv.slice(2);
const { runCode, createSandbox, poolReruns } = await import(join(pkg, 'dist/index.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sb = await createSandbox({ maxFsBytes: 256 << 20 });
await sb.writeFile('a.js', 'console.log(process.argv[2].length)');
await sb.writeFile('big', Buffer.alloc(30 << 20, 7));
let lost = 0;
let bad = 0;
const ends = {};
for (let i = 0; i < Number(R); i++) {
  const b = poolReruns();
  const n = runCode("setTimeout(() => console.log('n'), 2500)", {
    memoryLimitMb: 16,
    timeoutMs: 60000,
  }).then(
    (r) => r,
    (e) => ({ exitCode: e.code }),
  );
  await sleep(300);
  const e = await sb
    .exec('a.js', {
      args: ['y'.repeat(Number(M) << 20)],
      memoryLimitMb: Number(limit),
      timeoutMs: 60000,
    })
    .then(
      (r) => r,
      (x) => ({ termination: x.code }),
    );
  const x = await n;
  if (poolReruns() - b > 0) lost++;
  const k = e.termination ?? (e.stateRefused ? e.stateRefused.slice(0, 30) : `exit ${e.exitCode}`);
  ends[k] = (ends[k] ?? 0) + 1;
  if (x.exitCode !== 0) bad++;
}
console.log(
  `args ${M} MiB, limit ${limit}: rounds with a lost worker ${lost} of ${R}; exec ends ${JSON.stringify(ends)}; neighbour failed ${bad}`,
);
process.exit(0);
