// The layer's bound (ADR-0572 Consequences: entries touched since the last run + entries of marked directories):
// `node --expose-gc bound.mjs <isolate-host package> <artifact>`, public API only. Idle memory is heap + ArrayBuffers
// over the sandbox's own start, the mean of 8 sandboxes; times are one sandbox's, the median of 8.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [pkg, artifact] = process.argv.slice(2);
const { createSandbox, registerTemplate } = await import(join(pkg, 'dist/index.js'));
const template = await registerTemplate(readFileSync(artifact));
const N = 8;
const held = () => {
  for (let i = 0; i < 3; i++) global.gc();
  const m = process.memoryUsage();
  return (m.heapUsed + m.arrayBuffers) / 1024;
};
const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const timed = async (fn) => {
  const t = performance.now();
  await fn();
  return performance.now() - t;
};
const dirs = async (sb) => {
  const out = [];
  let entries = 0;
  const walk = async (d) => {
    out.push(d);
    for (const e of await sb.list(d)) {
      entries++;
      if (e.type === 'directory' || e.isDirectory) await walk(`${d}/${e.name}`);
    }
  };
  await walk('/node_modules');
  return { out, entries };
};
const base = held();
const made = [];
const boxes = [];
for (let i = 0; i < N; i++)
  made.push(await timed(async () => boxes.push(await createSandbox({ template }))));
console.log(
  `createSandbox median ${med(made).toFixed(2)} ms; idle ${((held() - base) / N).toFixed(1)} KiB per sandbox`,
);
for (const sb of boxes) await sb.writeFile('/workspace/empty.cjs', '');
const exec = async (sb) => {
  const r = await sb.exec('empty.cjs');
  if (r.exitCode !== 0 || r.stateRefused || r.termination) throw new Error(JSON.stringify(r));
};
const ops = async (label) => {
  const own = [];
  const lib = [];
  const run = [];
  for (const sb of boxes) {
    own.push(await timed(() => sb.writeFile('/workspace/own.bin', new Uint8Array(10240))));
    lib.push(
      await timed(() => sb.writeFile('/node_modules/pdf-lib/own.bin', new Uint8Array(10240))),
    );
    run.push(await timed(() => exec(sb)));
  }
  console.log(
    `${label}: writeFile 10 KiB own ${med(own).toFixed(2)} ms, in pdf-lib ${med(lib).toFixed(2)} ms; empty exec ${med(run).toFixed(0)} ms; idle ${((held() - base) / N).toFixed(0)} KiB per sandbox`,
  );
};
await ops('untouched');
let seen;
const walks = [];
for (const sb of boxes)
  walks.push(
    await timed(async () => {
      seen = await dirs(sb);
    }),
  );
console.log(
  `whole walk by list(): ${seen.out.length} directories, ${seen.entries} entries, ${med(walks).toFixed(0)} ms; idle ${((held() - base) / N).toFixed(0)} KiB per sandbox`,
);
for (const sb of boxes) await exec(sb);
console.log(`after a run boundary: idle ${((held() - base) / N).toFixed(0)} KiB per sandbox`);
// One sandbox: each host write counts the whole state (its marked directories' entries) against the cap.
await Promise.all(boxes.splice(1).map((sb) => sb.destroy()));
const before = held();
const each = [];
for (const d of seen.out) each.push(await timed(() => boxes[0].writeFile(`${d}/mark`, '')));
const part = (a, b) => med(each.slice(a, b)).toFixed(2);
console.log(
  `a file written into each of ${each.length} directories, one sandbox: ${each.reduce((a, b) => a + b, 0).toFixed(0)} ms; per write, the first hundred ${part(0, 100)} ms, the middle ${part(345, 445)}, the last ${part(689, 789)}; +${(held() - before).toFixed(0)} KiB`,
);
for (const label of ['every directory marked', 'every directory marked, after a run']) {
  const own = [];
  const run = [];
  for (let i = 0; i < 8; i++) {
    own.push(await timed(() => boxes[0].writeFile('/workspace/own.bin', new Uint8Array(10240))));
    run.push(await timed(() => exec(boxes[0])));
  }
  console.log(
    `${label}: writeFile 10 KiB own ${med(own).toFixed(2)} ms; empty exec ${med(run).toFixed(0)} ms`,
  );
}
process.exit(0);
