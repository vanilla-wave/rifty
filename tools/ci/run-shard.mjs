#!/usr/bin/env node
// One CI shard of a Playwright lane: --list the lane, plan by recorded durations (LPT),
// run this shard's units via --test-list, write test-ids/<lane>-<i>.json for `CI gate`'s
// completeness check (tools/checks/ci-gate.mjs). A shard planned or executing zero tests,
// a plan/selection mismatch, or a Vite dep re-optimize reload after the first test began is red.
// usage: node tools/ci/run-shard.mjs <lane> <i>/<N> <command...>   (command = a `playwright test` script)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planShards, unitDurations, unitsOf } from './shard-plan.mjs';
import { pastTimeoutNotices } from './test-ids-reporter.mjs';

const REPORTER = fileURLToPath(new URL('./test-ids-reporter.mjs', import.meta.url));
const DURATIONS = fileURLToPath(new URL('./test-durations.json', import.meta.url));

/**
 * Vite dep-optimize reload lines (`<epoch ms>\t<message>`) at or after the first test began, each
 * named by the last test begun before it (reporter and Vite share the runner's wall clock).
 */
export function depOptimizeErrors(logText, tests) {
  if (tests.length === 0) return [];
  const byStart = [...tests].sort((a, b) => a.start - b.start);
  const errors = [];
  for (const line of logText.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const at = Number(line.slice(0, tab));
    if (at < byStart[0].start) continue; // webServer start / globalSetup warm-up
    const last = byStart.findLast((t) => t.start <= at);
    errors.push(
      `Vite re-optimized dependencies mid-run (${line.slice(tab + 1).trim()}) ${
        at <= last.end ? 'during' : 'after'
      } ${last.id} — add the dependency to optimizeDeps.include; never retry`,
    );
  }
  return errors;
}

/** Errors of one finished shard: zero tests, selection ≠ plan, planned but not executed. */
export function shardErrors(plannedIds, run) {
  const errors = [];
  const selected = new Set(run.listed);
  const planned = new Set(plannedIds);
  const executed = new Set(run.tests.map((t) => t.id));
  if (planned.size === 0) errors.push('shard planned zero tests');
  if (executed.size === 0) errors.push('shard executed zero tests');
  for (const id of planned) if (!selected.has(id)) errors.push(`planned, not selected: ${id}`);
  for (const id of selected) if (!planned.has(id)) errors.push(`selected, not planned: ${id}`);
  for (const id of selected) if (!executed.has(id)) errors.push(`selected, not executed: ${id}`);
  return errors;
}

function playwright(command, extra, env) {
  const [bin, ...args] = command;
  const r = spawnSync(bin, [...args, ...extra], {
    stdio: 'inherit',
    env: { ...process.env, PW_TEST_REPORTER: REPORTER, ...env },
  });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

function main() {
  const [lane, spec, ...command] = process.argv.slice(2);
  const m = /^(\d+)\/(\d+)$/.exec(spec ?? '');
  if (!lane || !m || command.length === 0) {
    throw new Error('usage: run-shard.mjs <lane> <i>/<N> <command...>');
  }
  const [shard, total] = [Number(m[1]), Number(m[2])];
  if (shard < 1 || shard > total) throw new Error(`shard ${spec} out of range`);
  // Under cwd (the repo root in CI): the report test-ids/<lane>-<i>.json, scratch in work/.
  const dir = resolve('test-ids');
  mkdirSync(resolve(dir, 'work'), { recursive: true });
  const base = resolve(dir, 'work', `${lane}-${shard}`);
  const report = resolve(dir, `${lane}-${shard}.json`);
  const [listOut, runOut, viteLog] = [`${base}.list.json`, `${base}.run.json`, `${base}.vite.log`];
  for (const stale of [report, listOut, runOut, viteLog]) rmSync(stale, { force: true }); // log appends

  if (playwright(command, ['--list'], { RIFTY_TEST_IDS_OUT: listOut }) !== 0) {
    throw new Error(`${lane}: --list failed`);
  }
  const { listed } = JSON.parse(readFileSync(listOut, 'utf8'));
  const unitOf = (id) => id.split(' › ').slice(0, 2).join(' › ');
  const durations = JSON.parse(readFileSync(DURATIONS, 'utf8'))[lane] ?? {};
  const mine = planShards(unitsOf(listed.map((id) => ({ unit: unitOf(id) }))), durations, total)[
    shard - 1
  ];
  const plannedIds = listed.filter((id) => mine.includes(unitOf(id)));
  console.log(
    `${lane} ${spec}: ${mine.length} files, ${plannedIds.length} tests\n  ${mine.join('\n  ')}`,
  );

  const errors = [];
  let status = 1;
  if (mine.length === 0) {
    errors.push('shard planned zero tests');
  } else {
    // One shard runs the lane whole: --test-list matches a test by its declaring file and
    // its loaded file at once, so it cannot select tests a spec imports from another file
    // (e2e-prod loads ../e2e specs). Several shards: such a test reds as planned, not selected.
    writeFileSync(`${base}.test-list`, `${mine.join('\n')}\n`);
    const select = total === 1 ? [] : ['--test-list', `${base}.test-list`];
    status = playwright(command, select, {
      RIFTY_TEST_IDS_OUT: runOut,
      RIFTY_DEP_OPTIMIZE_LOG: viteLog,
    });
    if (!existsSync(runOut)) {
      errors.push('test-ids reporter wrote nothing');
    } else {
      const run = JSON.parse(readFileSync(runOut, 'utf8'));
      errors.push(...shardErrors(plannedIds, run));
      for (const n of pastTimeoutNotices(lane, spec, run.tests)) process.stdout.write(`${n}\n`);
      if (existsSync(viteLog))
        errors.push(...depOptimizeErrors(readFileSync(viteLog, 'utf8'), run.tests));
      writeFileSync(
        report,
        `${JSON.stringify({
          lane,
          shard,
          total,
          listed: [...listed].sort(),
          executed: [...new Set(run.tests.map((t) => t.id))].sort(),
          durations: unitDurations(run.tests),
        })}\n`,
      );
    }
  }
  for (const e of errors) process.stdout.write(`::error::${lane} ${spec}: ${e}\n`);
  process.exit(errors.length > 0 ? 1 : status);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
