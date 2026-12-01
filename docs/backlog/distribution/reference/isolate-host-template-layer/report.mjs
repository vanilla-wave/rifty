// Per-pair differences (before − after) of pair.mjs's out.jsonl; kept pairs only, the dropped counted.
import { readFileSync } from 'node:fs';
const recs = readFileSync(process.argv[2], 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const med = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const f = (x) => (Math.abs(x) < 10 ? x.toFixed(1) : x.toFixed(0));
const spread = (xs) => `${f(med(xs))} [${f(Math.min(...xs))}…${f(Math.max(...xs))}]`;
for (const name of [...new Set(recs.map((r) => r.row))]) {
  const all = recs.filter((r) => r.row === name);
  const kept = all.filter((r) => r.kept);
  if (kept.length === 0) {
    console.log(`${name}: 0 of ${all.length} pairs kept`);
    continue;
  }
  const of = (r, w) => r.runs.find((x) => x.which === w);
  const per = (key, w) => kept.map((r) => key(of(r, w)));
  const diffs = (key) => kept.map((r) => key(of(r, 'before')) - key(of(r, 'after')));
  const show = (label, key, unit) => {
    const d = diffs(key);
    console.log(
      `${name} ${label}: before ${f(med(per(key, 'before')))}, after ${f(med(per(key, 'after')))} ${unit}; difference per pair ${spread(d)} ${unit}, before > after in ${d.filter((x) => x > 0).length}/${d.length}`,
    );
  };
  console.log(
    `${name}: ${kept.length} of ${all.length} pairs kept; rest of machine before ${spread(kept.map((r) => of(r, 'before').rest))}, after ${spread(kept.map((r) => of(r, 'after').rest))} cores; load ${f(Math.min(...kept.flatMap((r) => r.runs.map((x) => x.load))))}–${f(Math.max(...kept.flatMap((r) => r.runs.map((x) => x.load))))}`,
  );
  show('exec latency (median of the run)', (x) => med(x.lat), 'ms');
  if (all[0].runs[0].n > 1) show('round (all at once)', (x) => x.wall, 'ms');
  show('consumer CPU per exec', (x) => x.cpuMs / x.n, 'ms');
  show('consumer peak RSS over idle', (x) => x.peakMiB, 'MiB');
  show('workers peak RSS, sum', (x) => x.workers.sum, 'MiB');
  show('one worker peak RSS', (x) => x.workers.max, 'MiB');
  const spawned = (w) => kept.reduce((k, r) => k + of(r, w).workers.spawned, 0);
  const runs = kept.reduce((k, r) => k + of(r, 'before').n, 0);
  console.log(
    `${name} workers spawned over ${runs} execs: before ${spawned('before')}, after ${spawned('after')}`,
  );
}
