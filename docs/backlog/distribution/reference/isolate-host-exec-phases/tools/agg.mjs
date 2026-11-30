// agg.mjs <run dir>... : columns = runs, rows = phases (median ms), from each run's calls.json
import { readFileSync } from 'node:fs';
const { PHASES } = await import(
  new URL(
    '../../../../../../packages/isolate-host/scripts/exec-phases/breakdown.mjs',
    import.meta.url,
  ).href
);
const PHASE_LABELS = PHASES.map((p) => p[0]);
const med = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const f = (x) => (x === undefined ? '' : x < 10 ? x.toFixed(1) : x.toFixed(0));
const runs = process.argv
  .slice(2)
  .map((d) => ({ d, rows: JSON.parse(readFileSync(`${d}/calls.json`, 'utf8')) }));
const n = runs[0].rows[0].phases.length;
const labels = PHASE_LABELS ?? Array.from({ length: n }, (_, i) => `#${i}`);
console.log(`| phase | ${runs.map((r) => r.d.split('/').pop().replace('.d', '')).join(' | ')} |`);
console.log(`|---|${runs.map(() => '---').join('|')}|`);
for (let i = 0; i < n; i++)
  console.log(
    `| ${labels[i]} | ${runs.map((r) => f(med(r.rows.map((x) => x.phases[i])))).join(' | ')} |`,
  );
console.log(`| wall | ${runs.map((r) => f(med(r.rows.map((x) => x.wall)))).join(' | ')} |`);
console.log(
  `| Σ medians | ${runs.map((r) => f(r.rows[0].phases.reduce((s, _, i) => s + med(r.rows.map((x) => x.phases[i])), 0))).join(' | ')} |`,
);
console.log(`| calls | ${runs.map((r) => r.rows.length).join(' | ')} |`);
for (const k of ['enc', 'dec', 'parse', 'b64', 'compile', 'boot', 'restore', 'runFile', 'snapshot'])
  console.log(
    `| cpu ${k} | ${runs.map((r) => f(med(r.rows.map((x) => x.cpu[k]).filter((v) => v !== undefined)))).join(' | ')} |`,
  );
for (const k of ['restore', 'runFile', 'snapshot'])
  console.log(
    `| isolate wall ${k} | ${runs.map((r) => f(med(r.rows.map((x) => x.isolateWall[k])))).join(' | ')} |`,
  );
for (const k of ['jsonParse', 'b64', 'stateTransfer', 'poolRx'])
  console.log(
    `| ${k} | ${runs.map((r) => f(med(r.rows.map((x) => x[k]).filter((v) => v !== undefined)))).join(' | ')} |`,
  );
console.log(
  `| fresh worker | ${runs.map((r) => r.rows.filter((x) => x.freshWorker).length).join(' | ')} |`,
);
