#!/usr/bin/env node
// One CI shard of a vitest lane, the node counterpart of run-shard.mjs: `vitest list --filesOnly`
// the lane, plan its files by recorded durations (LPT, shard-plan.mjs), run this shard's files,
// write test-ids/<lane>-<i>.json for `CI gate`'s completeness check (tools/checks/ci-gate.mjs).
// Unit = `[project] › file`: a file runs whole (no -t; `.only` is an error under CI), so every file
// once ⇒ every test once, and listing files costs ~1 s where collecting every test imports them all.
// Red: a shard planned or running zero files, a file run but not planned or planned but not run.
// `vitest --shard` splits by file count; a few files dominate this lane, so it would not balance.
// usage: node tools/ci/run-vitest-shard.mjs <lane> <i>/<N> [vitest args...]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planShards, vitestUnit } from './shard-plan.mjs';

const REPORTER = fileURLToPath(new URL('./vitest-ids-reporter.mjs', import.meta.url));
/** CLI reporters replace the config's: the registry lane reporter (ADR-0586) is named here too. */
const REGISTRY_REPORTER = fileURLToPath(
  new URL('../registry/src/vitest-lane-reporter.ts', import.meta.url),
);
const DURATIONS = fileURLToPath(new URL('./test-durations.json', import.meta.url));
/** The vitest CLI of this repo (its package `exports` hides `vitest.mjs`, the `bin`). */
function vitestCli() {
  let dir = dirname(createRequire(import.meta.url).resolve('vitest'));
  while (!existsSync(join(dir, 'package.json'))) dir = dirname(dir);
  return join(dir, 'vitest.mjs');
}
const VITEST = vitestCli();

/** Errors of one finished shard: zero files, a file run but not planned or planned but not run. */
export function vitestShardErrors(planned, ran) {
  const errors = [];
  const [p, r] = [new Set(planned), new Set(ran)];
  if (p.size === 0) errors.push('shard planned zero files');
  if (r.size === 0) errors.push('shard ran zero files');
  for (const u of p) if (!r.has(u)) errors.push(`planned, not run: ${u}`);
  for (const u of r) if (!p.has(u)) errors.push(`run, not planned: ${u}`);
  if (ran.length !== r.size) errors.push('a file was reported twice');
  return errors;
}

function vitest(args, env = {}) {
  const r = spawnSync(process.execPath, [VITEST, ...args], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

function main() {
  const [lane, spec, ...args] = process.argv.slice(2);
  const m = /^(\d+)\/(\d+)$/.exec(spec ?? '');
  if (!lane || !m) throw new Error('usage: run-vitest-shard.mjs <lane> <i>/<N> [vitest args...]');
  if (!existsSync(VITEST)) throw new Error(`vitest CLI not found at ${VITEST}`);
  const [shard, total] = [Number(m[1]), Number(m[2])];
  if (shard < 1 || shard > total) throw new Error(`shard ${spec} out of range`);
  const cwd = process.cwd();
  const dir = resolve('test-ids');
  mkdirSync(resolve(dir, 'work'), { recursive: true });
  const base = resolve(dir, 'work', `${lane}-${shard}`);
  const report = resolve(dir, `${lane}-${shard}.json`);
  const [listOut, runOut] = [`${base}.list.json`, `${base}.run.json`];
  for (const stale of [report, listOut, runOut]) rmSync(stale, { force: true });

  if (vitest(['list', '--filesOnly', `--json=${listOut}`, ...args]) !== 0 || !existsSync(listOut))
    throw new Error(`${lane}: vitest list failed`);
  /** @type {{ file: string, projectName?: string }[]} */
  const files = JSON.parse(readFileSync(listOut, 'utf8'));
  const fileOf = new Map(files.map((f) => [vitestUnit(cwd, f.file, f.projectName ?? ''), f.file]));
  const listed = [...fileOf.keys()].sort();
  const durations = JSON.parse(readFileSync(DURATIONS, 'utf8'))[lane] ?? {};
  const mine = planShards(listed, durations, total)[shard - 1];
  console.log(`${lane} ${spec}: ${mine.length} of ${listed.length} files\n  ${mine.join('\n  ')}`);

  const errors = [];
  let status = 1;
  if (mine.length === 0) {
    errors.push('shard planned zero files');
  } else {
    // Absolute paths: vitest matches an absolute filter by prefix, a relative one by substring.
    const selected = [...new Set(mine.map((u) => fileOf.get(u)))];
    const reporters = ['default', REPORTER, REGISTRY_REPORTER].map((r) => `--reporter=${r}`);
    status = vitest(['run', ...args, ...reporters, ...selected], {
      RIFTY_TEST_IDS_OUT: runOut,
    });
    if (!existsSync(runOut)) {
      errors.push('test-ids reporter wrote nothing');
    } else {
      /** @type {{ files: { file: string, project: string, tests: number, seconds: number, hooks?: { suite: string, beforeAll: number, afterAll: number }[], loopGap?: number }[] }} */
      const run = JSON.parse(readFileSync(runOut, 'utf8'));
      const ran = run.files.map((f) => vitestUnit(cwd, f.file, f.project));
      errors.push(...vitestShardErrors(mine, ran));
      writeFileSync(
        report,
        `${JSON.stringify({
          lane,
          shard,
          total,
          listed,
          executed: [...new Set(ran)].sort(),
          tests: run.files.reduce((n, f) => n + f.tests, 0),
          durations: Object.fromEntries(run.files.map((f, i) => [ran[i], f.seconds])),
          hooks: Object.fromEntries(
            run.files.flatMap((f, i) => (f.hooks?.length ? [[ran[i], f.hooks]] : [])),
          ),
          loopGaps: Object.fromEntries(
            run.files.flatMap((f, i) =>
              typeof f.loopGap === 'number' ? [[ran[i], f.loopGap]] : [],
            ),
          ),
          cpu: cpus()[0]?.model.trim() ?? '',
        })}\n`,
      );
    }
  }
  for (const e of errors) process.stdout.write(`::error::${lane} ${spec}: ${e}\n`);
  process.exit(errors.length > 0 ? 1 : status);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
