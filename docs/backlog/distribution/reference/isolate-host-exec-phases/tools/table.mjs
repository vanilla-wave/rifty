// table.mjs: the README's phase table and the numbers the projections use, from runs/r2/*.calls.json.gz
// and *.start.jsonl (a worker's process start → listening on stdin). True medians; pdf alone and pdf 8
// pool the calls of their three kept probed runs.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const R2 = new URL('../runs/r2/', import.meta.url);
const med = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const calls = (f) =>
  JSON.parse(gunzipSync(readFileSync(new URL(`${f}.calls.json.gz`, R2))).toString());
const f = (x) => (x < 10 ? x.toFixed(1) : x.toFixed(0));
const COLUMNS = {
  'empty 1': ['W4.15.1-ph-empty-1'],
  'empty 4': ['W4.3.1-ph-empty-4'],
  'empty 8': ['W5.6.1-ph-empty-8'],
  'pdf 1': ['W4.21.1-ph-pdf-1', 'W6.9.1-ph-pdf-1', 'W6.11.1-ph-pdf-1'],
  'pdf 4': ['W4.4.1-ph-pdf-4'],
  'pdf 8': ['W5.7.1-ph-pdf-8', 'W6.13.1-ph-pdf-8', 'W6.15.1-ph-pdf-8'],
  'xlsx 1': ['W4.2.1-ph-xlsx-1'],
  'xlsx 4': ['W4.5.1-ph-xlsx-4'],
  'xlsx 8': ['W5.8.1-ph-xlsx-8'],
};
const rows = Object.fromEntries(
  Object.entries(COLUMNS).map(([k, files]) => [k, files.flatMap(calls)]),
);
const line = (label, value) =>
  console.log(
    `| ${label} | ${Object.keys(rows)
      .map((k) => value(rows[k], k))
      .join(' | ')} |`,
  );
line('phase', (_, k) => k);
for (let i = 0; i < 17; i++) line(i + 1, (r) => f(med(r.map((c) => c.phases[i]))));
line('wall', (r) => f(med(r.map((c) => c.wall))));
line('wall per run', (_, k) =>
  COLUMNS[k].map((x) => f(med(calls(x).map((c) => c.wall)))).join('/'),
);
line('sum of medians', (r) => {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += med(r.map((c) => c.phases[i]));
  return f(sum);
});
line('calls', (r) => r.length);
for (const [k, i] of [
  ['restore', 9],
  ['runFile', 10],
  ['snapshot', 11],
]) {
  line(`cpu ${k}, per run`, (_, c) =>
    COLUMNS[c].map((x) => f(med(calls(x).map((y) => y.cpu[k])))).join('/'),
  );
  line(`cpu / phase ${i + 1}, per run`, (_, c) =>
    COLUMNS[c].map((x) => med(calls(x).map((y) => y.cpu[k] / y.phases[i])).toFixed(2)).join('/'),
  );
}
line('guest run cpu / isolate wall, median gap ms', (_, c) =>
  COLUMNS[c]
    .map((x) => {
      const r = calls(x);
      const q = med(r.map((y) => y.cpu.runFile / y.isolateWall.runFile)).toFixed(2);
      return `${q} (${f(med(r.map((y) => y.isolateWall.runFile - y.cpu.runFile)))})`;
    })
    .join(' / '),
);
line('phase 11 per run', (_, c) =>
  COLUMNS[c].map((x) => f(med(calls(x).map((y) => y.phases[10])))).join('/'),
);
line('worker start → listening', (_, k) =>
  COLUMNS[k]
    .map((x) => {
      let text;
      try {
        text = readFileSync(new URL(`${x}.start.jsonl`, R2), 'utf8');
      } catch {
        return '-';
      }
      const started = new Map();
      const spans = [];
      for (const e of text
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))) {
        if (e.ev === 'start') started.set(e.p, e);
        else if (started.has(e.p)) spans.push(started.get(e.p).uptime + e.t - started.get(e.p).t);
      }
      return f(med(spans));
    })
    .join('/'),
);
