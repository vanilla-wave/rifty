#!/usr/bin/env node
// Job-summary counts from a Playwright JSON report: how many tests passed only
// on retry (status `flaky`). Counting week before e2e retries go to 0; retries
// themselves are not changed here.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function* tests(suite, path) {
  const here = suite.title ? [...path, suite.title] : path;
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) yield { title: [...here, spec.title].join(' › '), test };
  }
  for (const child of suite.suites ?? []) yield* tests(child, here);
}

/** Markdown for `$GITHUB_STEP_SUMMARY`. */
export function summarize(report, label) {
  const { expected, unexpected, flaky, skipped } = report.stats;
  const lines = [
    `### ${label}: ${flaky} passed only on retry`,
    '',
    `passed first try ${expected} · passed only on retry ${flaky} · failed ${unexpected} · skipped ${skipped}`,
  ];
  const retried = [];
  for (const suite of report.suites ?? []) {
    for (const { title, test } of tests(suite, [])) {
      if (test.status === 'flaky') retried.push(`- ${title} (${test.results.length} attempts)`);
    }
  }
  if (retried.length !== flaky) {
    throw new Error(`report lists ${retried.length} flaky tests; stats.flaky=${flaky}`);
  }
  if (retried.length > 0) lines.push('', ...retried);
  return `${lines.join('\n')}\n`;
}

function main() {
  const [file, label] = process.argv.slice(2);
  if (!file || !label) throw new Error('usage: e2e-retry-summary.mjs <report.json> <label>');
  process.stdout.write(summarize(JSON.parse(readFileSync(file, 'utf8')), label));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
