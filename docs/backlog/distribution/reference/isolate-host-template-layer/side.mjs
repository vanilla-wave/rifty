// One build's consumer: `node --expose-gc side.mjs <package dir> <artifact>`, driven by pair.mjs over
// IPC. {op:'exec', file, n}: n sandboxes run `file` at once (n 1 = one exec); answers each latency, the
// round's wall, this process's CPU (its threads) and its peak RSS over the RSS after a gc().
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [pkg, artifact] = process.argv.slice(2);
const { createSandbox, registerTemplate } = await import(join(pkg, 'dist/index.js'));
const template = await registerTemplate(readFileSync(artifact));
const boxes = [];
const gens = join(pkg, 'tests/fixtures/template');
async function box(i) {
  boxes[i] ??= await createSandbox({ template });
  return boxes[i];
}
process.on('message', async ({ op, file, n, id }) => {
  if (op === 'prepare') {
    for (let i = 0; i < n; i++) {
      const sb = await box(i);
      for (const f of ['empty.cjs', 'pdf.cjs', 'xlsx.cjs'])
        await sb.writeFile(`/workspace/${f}`, f === 'empty.cjs' ? '' : readFileSync(join(gens, f)));
    }
    process.send({ id });
    return;
  }
  const sbs = [];
  for (let i = 0; i < n; i++) sbs.push(await box(i));
  global.gc();
  const base = process.memoryUsage.rss();
  let peak = base;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage.rss());
  }, 5);
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  const lat = await Promise.all(
    sbs.map(async (sb) => {
      const t = performance.now();
      const r = await sb.exec(file, { args: ['out'] });
      if (r.exitCode !== 0 || r.stateRefused || r.termination)
        throw new Error(
          `${file}: ${JSON.stringify({ e: r.exitCode, s: r.stateRefused, t: r.termination })}`,
        );
      return performance.now() - t;
    }),
  );
  const wall = performance.now() - t0;
  const c = process.cpuUsage(c0);
  clearInterval(timer);
  process.send({
    id,
    lat,
    wall,
    cpuMs: (c.user + c.system) / 1000,
    peakMiB: (Math.max(peak, process.memoryUsage.rss()) - base) / 2 ** 20,
  });
});
process.send({ ready: true });
