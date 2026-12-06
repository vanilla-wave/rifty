#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
// Reduce applicable CI job results into the one `CI gate` verdict (ADR-0323 §4).
// Heavy jobs carry `!cancelled() && code != 'false'` conditions, so when
// change-scope dies they fail open and run; the gate still names the dead
// dependency instead of miscalling its empty output an invalid classification.
// Review rounds (a draft, or a push to a ready PR) run static + node and
// withhold the browser lanes: the gate then fails, never reads as a merge verdict
// (ADR-0323 corrections 2026-11-24, 2026-12-06c). A non-green static stage
// (lint-and-typecheck) withholds them too: red, never a cancelled or absent
// gate (correction 2026-12-06). Heavy lanes wait on the static stage only; the build job runs
// beside them and the deploy lane, which serves its playground-dist, waits on it: a non-green
// build is red here and withholds that lane. When the heavy lanes had to run, every sharded
// lane (tools/ci/run-shard.mjs, run-vitest-shard.mjs) must together execute its full list, each
// test once; on a review round, the node `run` lane.
import { fileURLToPath } from 'node:url';

/** Lanes whose shards upload `test-ids-<lane>-<i>` (ci.yml); a report of any other lane is red. */
export const TEST_ID_LANES = [
  'node-run',
  'browser-unit',
  'no-coi',
  'e2e-heavy',
  'e2e-light',
  'e2e-prod',
  'e2e-hosted',
  'landing',
];

const sample = (ids) =>
  `${ids.slice(0, 5).join('; ')}${ids.length > 5 ? ` (+${ids.length - 5} more)` : ''}`;

/** Union of executed test ids per lane = its --list, each id in exactly one shard. */
export function checkTestIds(reports, lanes = TEST_ID_LANES) {
  const errors = [];
  for (const r of reports) {
    if (!TEST_ID_LANES.includes(r.lane))
      errors.push(`test ids: lane '${r.lane}' has no CI gate entry`);
  }
  for (const lane of lanes) {
    const mine = reports.filter((r) => r.lane === lane);
    if (mine.length === 0) {
      errors.push(`${lane}: no test-ids report — a shard never ran or did not upload`);
      continue;
    }
    const totals = [...new Set(mine.map((r) => r.total))];
    if (totals.length !== 1) {
      errors.push(`${lane}: shards disagree on the shard total (${totals.join(', ')})`);
      continue;
    }
    for (let i = 1; i <= totals[0]; i++) {
      const n = mine.filter((r) => r.shard === i).length;
      if (n !== 1) errors.push(`${lane}: shard ${i}/${totals[0]} has ${n} reports; expected 1`);
    }
    for (const r of mine) {
      if (!(r.shard >= 1 && r.shard <= totals[0]))
        errors.push(`${lane}: stray shard ${r.shard}/${totals[0]}`);
    }
    const listed = JSON.stringify([...mine[0].listed].sort());
    if (mine.some((r) => JSON.stringify([...r.listed].sort()) !== listed)) {
      errors.push(`${lane}: shards listed different tests — no single full list to check against`);
      continue;
    }
    const full = new Set(mine[0].listed);
    if (full.size === 0) errors.push(`${lane}: --list found zero tests`);
    const ranIn = new Map();
    for (const r of mine) {
      if (r.executed.length === 0)
        errors.push(`${lane}: shard ${r.shard}/${r.total} executed zero tests`);
      for (const id of r.executed) ranIn.set(id, [...(ranIn.get(id) ?? []), r.shard]);
    }
    const twice = [...ranIn]
      .filter(([, s]) => s.length > 1)
      .map(([id, s]) => `${id} [${s.join(',')}]`);
    if (twice.length > 0)
      errors.push(`${lane}: ${twice.length} tests ran in more than one shard: ${sample(twice)}`);
    const extra = [...ranIn.keys()].filter((id) => !full.has(id));
    if (extra.length > 0)
      errors.push(`${lane}: ${extra.length} executed tests are not in --list: ${sample(extra)}`);
    const lost = [...full].filter((id) => !ranIn.has(id));
    if (lost.length > 0)
      errors.push(`${lane}: ${lost.length} listed tests executed in no shard: ${sample(lost)}`);
  }
  return errors;
}

export function evaluateGate({
  code,
  changeScope,
  lint,
  build,
  unit,
  e2e,
  deploy,
  browserUnit,
  noCoi,
  draft,
  bounce,
  testIds,
}) {
  const errors = [];
  const require = (name, actual, expected) => {
    if (actual !== expected) errors.push(`${name} concluded '${actual}'; expected '${expected}'`);
  };
  require('lint-and-typecheck', lint, 'success');
  require('build', build, 'success');

  let heavyExpected = 'success';
  if (code === 'true') {
    require('change-scope', changeScope, 'success');
  } else if (code === 'false') {
    require('change-scope', changeScope, 'success');
    heavyExpected = 'skipped';
  } else if (changeScope === 'success') {
    errors.push(`change-scope emitted invalid code='${code}'`);
  } else {
    const next =
      draft === 'true'
        ? 'browser lanes withheld on draft — mark the PR ready for review (fresh run)'
        : bounce === 'true'
          ? 'push to a ready PR: browser lanes withheld, the PR returns to draft — after a clean review mark it ready for review'
          : lint !== 'success'
            ? 'heavy lanes withheld behind the static stage — fix it and push'
            : "heavy suite fails open; a red your diff doesn't explain → docs/process/rules/flake-incidents.md";
    errors.push(`change-scope concluded '${changeScope}' before classifying; ${next}`);
  }

  let browserExpected = heavyExpected;
  if (code !== 'false' && draft === 'true') {
    browserExpected = 'skipped';
    errors.push(
      'draft PR: review round, browser lanes withheld — after a clean review mark it ready for review: that run is the merge verdict',
    );
  } else if (code !== 'false' && bounce === 'true') {
    browserExpected = 'skipped';
    errors.push(
      'push to a ready PR (or opened ready): browser lanes withheld, the PR returns to draft (ready-push.yml) — after a clean review mark it ready for review',
    );
  }
  if (lint !== 'success' && heavyExpected === 'success') {
    heavyExpected = 'skipped';
    browserExpected = 'skipped';
    errors.push(
      'heavy lanes withheld behind non-green static stage — fix lint-and-typecheck and push',
    );
  }

  let deployExpected = browserExpected;
  if (deployExpected === 'success' && build !== 'success') {
    deployExpected = 'skipped';
    errors.push('e2e-deploy withheld behind non-green build (its playground-dist) — fix and push');
  }
  require('unit-and-conformance', unit, heavyExpected);
  require('e2e-chromium', e2e, browserExpected);
  require('e2e-deploy', deploy, deployExpected);
  require('browser-unit-chromium', browserUnit, browserExpected);
  require('no-coi-chromium', noCoi, browserExpected);
  // a review round's node verdict is complete too: its `run` shards ran the full file list
  if (heavyExpected === 'success')
    errors.push(
      ...checkTestIds(testIds, browserExpected === 'success' ? TEST_ID_LANES : ['node-run']),
    );
  return errors;
}

function readTestIds(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

function main() {
  const errors = evaluateGate({
    code: process.env.CODE ?? '',
    changeScope: process.env.CHANGE_SCOPE_RESULT ?? '',
    lint: process.env.LINT_RESULT ?? '',
    build: process.env.BUILD_RESULT ?? '',
    unit: process.env.UNIT_RESULT ?? '',
    e2e: process.env.E2E_RESULT ?? '',
    deploy: process.env.DEPLOY_RESULT ?? '',
    browserUnit: process.env.BROWSER_UNIT_RESULT ?? '',
    noCoi: process.env.NO_COI_RESULT ?? '',
    draft: process.env.DRAFT ?? '',
    bounce: process.env.BOUNCE ?? '',
    testIds: readTestIds(process.env.TEST_IDS_DIR ?? 'test-ids'),
  });
  for (const error of errors) process.stdout.write(`::error::${error}\n`);
  if (errors.length > 0) process.exit(1);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
