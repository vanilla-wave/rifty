// An `exec` whose worker is new (ADR-0572's condition (a)): `node cold.mjs <isolate-host package> <artifact> <n>`:
// before each run this process's workers are killed while idle, so the run pays spawn, template and a cold compile;
// files alone, and pdf by 8 sandboxes at once.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [pkg, artifact, n] = process.argv.slice(2);
const { createSandbox, poolReruns, registerTemplate } = await import(join(pkg, 'dist/index.js'));
const template = await registerTemplate(readFileSync(artifact));
const kids = () =>
  readFileSync(`/proc/${process.pid}/task/${process.pid}/children`, 'utf8')
    .split(' ')
    .filter(Boolean)
    .map(Number);
const cold = async () => {
  for (const p of kids()) process.kill(p, 'SIGKILL');
  while (kids().length > 0) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 100));
};
const boxes = [];
for (let i = 0; i < 8; i++) {
  const sb = await createSandbox({ template });
  for (const f of ['empty.cjs', 'pdf.cjs', 'xlsx.cjs'])
    await sb.writeFile(
      `/workspace/${f}`,
      f === 'empty.cjs' ? '' : readFileSync(join(pkg, 'tests/fixtures/template', f)),
    );
  boxes.push(sb);
}
const once = async (sb, f) => {
  const t = performance.now();
  const r = await sb.exec(f, { args: ['out'] });
  if (r.exitCode !== 0 || r.stateRefused || r.termination) throw new Error(JSON.stringify(r));
  return performance.now() - t;
};
const show = (name, xs) => {
  const s = [...xs].sort((a, b) => a - b);
  console.log(
    `${name}: median ${s[s.length >> 1].toFixed(0)} ms [${s[0].toFixed(0)}…${s.at(-1).toFixed(0)}], n ${s.length}`,
  );
};
for (const f of ['empty.cjs', 'pdf.cjs', 'xlsx.cjs']) {
  const xs = [];
  for (let i = 0; i < Number(n); i++) {
    await cold();
    xs.push(await once(boxes[0], f));
  }
  show(`${f} alone, cold worker`, xs);
}
const xs = [];
for (let i = 0; i < 6; i++) {
  await cold();
  xs.push(...(await Promise.all(boxes.map((sb) => once(sb, 'pdf.cjs')))));
}
show('pdf.cjs, 8 at once, cold workers', xs);
console.log(`reruns ${poolReruns()}`);
process.exit(0);
