import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// LPT shard plan over test units (`[project] › file`, see test-ids-reporter.mjs).
// Durations only balance; they never decide membership: every listed unit lands in exactly
// one shard. A unit with no recorded duration weighs the mean of the recorded ones.

/** A vitest unit: `[project] › path relative to cwd` (posix). */
export function vitestUnit(cwd, file, project) {
  return `[${project}] › ${relative(cwd, file).split(sep).join('/')}`;
}

/** Sorted distinct units, in a deterministic order. */
export function unitsOf(tests) {
  return [...new Set(tests.map((t) => t.unit))].sort();
}

/**
 * @param {string[]} units
 * @param {Record<string, number>} durations seconds per unit
 * @param {number} total
 * @returns {string[][]} units per shard, index 0 = shard 1
 */
export function planShards(units, durations, total) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`shard total must be ≥ 1: ${total}`);
  const known = units.map((u) => durations[u]).filter((d) => typeof d === 'number' && d > 0);
  const fallback = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const weight = (u) =>
    typeof durations[u] === 'number' && durations[u] > 0 ? durations[u] : fallback;
  const ordered = [...new Set(units)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  const shards = Array.from({ length: total }, () => ({ load: 0, units: [] }));
  for (const unit of ordered) {
    let min = shards[0];
    for (const shard of shards) if (shard.load < min.load) min = shard;
    min.load += weight(unit);
    min.units.push(unit);
  }
  return shards.map((s) => s.units.sort());
}

/** Seconds per unit from one run's test attempts (summed, retries included). */
export function unitDurations(tests) {
  const out = {};
  for (const t of tests) out[t.unit] = (out[t.unit] ?? 0) + (t.end - t.start) / 1000;
  return out;
}

/**
 * Replace each lane's recorded durations with one run's (CI artifacts `test-ids-*`, downloaded
 * into `dir`). Lanes absent from the run keep theirs. usage: shard-plan.mjs record <dir>
 */
export function recordDurations(recorded, reports) {
  const next = { ...recorded };
  const lanes = new Map();
  for (const r of reports) lanes.set(r.lane, { ...lanes.get(r.lane), ...r.durations });
  for (const [lane, durations] of lanes) {
    next[lane] = Object.fromEntries(
      Object.entries(durations)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([unit, s]) => [unit, Math.round(s * 10) / 10]),
    );
  }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function main() {
  const [command, dir] = process.argv.slice(2);
  if (command !== 'record' || !dir) throw new Error('usage: shard-plan.mjs record <test-ids dir>');
  const file = fileURLToPath(new URL('./test-durations.json', import.meta.url));
  const reports = readdirSync(dir, { recursive: true })
    .filter((f) => /(?:^|\/)[^/]+-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
    .filter((r) => r.lane && r.durations);
  const next = recordDurations(JSON.parse(readFileSync(file, 'utf8')), reports);
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
