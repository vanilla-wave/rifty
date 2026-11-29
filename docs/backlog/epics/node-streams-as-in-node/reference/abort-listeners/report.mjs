// Row tables from runs.jsonl: per program row, Node's line, then each (chromium, host, realm) column's
// verdict per variant: `=` equal to Node, else rifty's line. `heap +…`/bench numbers are not compared
// (text kept). A row is keyed by its name (the text before ` => `).
// usage: node report.mjs [RUNS.jsonl] [--program m9] > results/<name>.txt
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--')) ?? join(here, 'results', 'runs.jsonl');
const only = args.includes('--program') ? args[args.indexOf('--program') + 1] : undefined;
const runs = readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const node = runs.find((r) => r.host === 'node');
const VARIANTS = ['today', 'A', 'B', 'C', 'Cl', 'Cs', 'D', 'Df'];
// One record per cell: a file that appended a second run of a cell is refused (rerun into a fresh file).
const seen = new Set();
for (const r of runs) {
  const cell = `${r.host} ${r.chromium} ${r.variant} ${r.realm}`;
  if (seen.has(cell)) throw new Error(`report: ${cell} appears twice in ${file}`);
  seen.add(cell);
}
const split = (line) => {
  const i = line.indexOf(' => ');
  return i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 4)];
};
/** The compared part: without heap figures. */
const core = (v) =>
  v
    .split(',')
    .filter((p) => !/^heap \+/.test(p))
    .join(',');
const columns = [
  ...new Set(
    runs
      .filter((r) => r.host !== 'node')
      .map((r) => `${r.chromium.split('.')[0]} ${r.host} ${r.realm}`),
  ),
];
const programs = [...new Set(runs.flatMap((r) => Object.keys(r.lines ?? {})))].filter(
  (p) => !only || p === `${only}.cjs`,
);
const out = [];
out.push(
  `# ${file.split('/').pop()}: ${runs.length} runs; Node ${node?.node ?? 'absent'}; core ${runs.find((r) => r.core)?.core ?? ''}`,
);
for (const r of runs.filter((x) => x.host !== 'node'))
  if (r.setup?.coreError || r.error || r.setup?.floorShim?.length)
    out.push(
      `# ${r.chromium.split('.')[0]} ${r.host} ${r.realm} ${r.variant}: ${r.error ?? ''}${r.setup?.coreError ? `core: ${r.setup.coreError}` : ''}${r.setup?.floorShim?.length ? ` floor shim: ${r.setup.floorShim.join(' ')}` : ''}`,
    );
for (const p of programs) {
  out.push('', `## ${p}`);
  const names = [];
  for (const r of runs)
    for (const l of r.lines?.[p] ?? []) if (!names.includes(split(l)[0])) names.push(split(l)[0]);
  for (const name of names) {
    const nl = (node?.lines?.[p] ?? []).map(split).find(([n]) => n === name)?.[1];
    out.push(`### ${name}`, `node: ${nl ?? '(no line)'}`);
    for (const col of columns) {
      const cells = [];
      for (const v of VARIANTS) {
        const r = runs.find(
          (x) => x.variant === v && `${x.chromium?.split('.')[0]} ${x.host} ${x.realm}` === col,
        );
        if (!r) continue;
        const l = (r.lines?.[p] ?? []).map(split).find(([n]) => n === name)?.[1];
        const shown = l === undefined ? '(no line)' : l;
        cells.push(
          `${v}: ${nl !== undefined && l !== undefined && core(l) === core(nl) ? `=${l === nl ? '' : ` (${l})`}` : shown}`,
        );
      }
      out.push(`${col} | ${cells.join(' | ')}`);
    }
  }
}
console.log(out.join('\n'));
