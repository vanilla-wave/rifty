#!/usr/bin/env node
// pnpm ci:sentry --run <id> [--all] [--dry-run] [--to <iso>] [--workflow <file>]… [--cache <dir>]
//   [--quota-floor <calls>]
// --workflow: the workflows whose runs it reads (default ci.yml and nightly.yml: every run re-files both).
// Env: GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY (owner/name), GITHUB_TOKEN or GH_TOKEN;
//   GITHUB_STEP_SUMMARY (optional: the run summary is appended there too).
// Exit: 0 filed (or, dry, printed), 2 incomplete data (nothing decided for the missing part; the
// next run re-files the window), 3 tool failure. Never a PR's verdict: it runs after the gate.
import { appendFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultCacheDir, instant } from './args.mjs';
import { IncompleteDataError, createClient } from './github.mjs';
import { FilingError, dryStore, fileOccurrences, githubIssues } from './sentry-issues.mjs';
import { collect, introducer } from './sentry.mjs';
import { githubSource } from './source.mjs';

/**
 * @param {import('./sentry.mjs').Collected} c
 * @param {import('./sentry-issues.mjs').Action[]} actions
 * @param {{ runId: number, dry: boolean, failed?: string[] }} o
 */
export function summary(c, actions, { runId, dry, failed = [] }) {
  const cell = (/** @type {string} */ s) => s.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
  return [
    `## flake-sentry — run ${runId}${dry ? ' (dry: nothing posted)' : ''}`,
    '',
    `Window ${c.from} .. ${c.to}. Every red test job in scope, one line per failing test id.`,
    '',
    '| run | job | event · branch | test id | outcome |',
    '|---|---|---|---|---|',
    ...c.rows.map(
      (r) =>
        `| ${r.run} | ${cell(r.job)} | ${r.event} · ${cell(r.branch)} | ${cell(r.what)} | ${cell(r.outcome)} |`,
    ),
    ...(c.rows.length ? [] : ['| — | — | — | — | no red test job |']),
    '',
    `### Issues${dry ? ' it would write' : ' written'} (${actions.length})`,
    '',
    ...actions.flatMap((a) => [
      `- ${a.kind} ${a.number === null ? '(new)' : `#${a.number}`}: ${cell(a.title)}`,
      ...(dry ? ['', '```', a.body.replace(/```/g, "'''"), '```', ''] : []),
    ]),
    ...(failed.length
      ? [
          '',
          `### Not filed (${failed.length}): this run is red, the next re-files the window`,
          '',
          ...failed.map((f) => `- ${cell(f)}`),
        ]
      : []),
  ].join('\n');
}

async function main() {
  const { values } = parseArgs({
    options: {
      run: { type: 'string' },
      all: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      to: { type: 'string' },
      workflow: { type: 'string', multiple: true, default: ['ci.yml', 'nightly.yml'] },
      cache: { type: 'string', default: defaultCacheDir(process.env) },
      'quota-floor': { type: 'string', default: '100' },
    },
  });
  const apiUrl = process.env.GITHUB_API_URL;
  const serverUrl = process.env.GITHUB_SERVER_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const runId = Number(values.run);
  if (!apiUrl || !serverUrl || !repo || !token || !Number.isSafeInteger(runId) || runId <= 0) {
    process.stderr.write(
      'ci:sentry needs --run <id>, GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_TOKEN or GH_TOKEN\n',
    );
    process.exit(3);
  }
  const to = instant(values.to ?? new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  const client = createClient({
    apiUrl,
    token,
    cacheDir: resolve(String(values.cache)),
    scope: `sentry ${to}`,
    quotaFloor: Number(values['quota-floor']),
    onWait: (m) => process.stderr.write(`${m}\n`),
  });
  const source = githubSource(client, repo, { workflows: values.workflow });
  const dry = values['dry-run'];
  try {
    const c = await collect(source, { repo, to, runId, all: values.all });
    const real = githubIssues({ apiUrl, token, repo });
    /** @type {FilingError | null} */
    let failure = null;
    const actions = await fileOccurrences(c.occurrences, dry ? dryStore(real) : real, {
      now: to,
      serverUrl,
      repo,
      introducedBy: introducer(source, c.tip),
    }).catch((/** @type {unknown} */ e) => {
      if (!(e instanceof FilingError)) throw e;
      failure = e;
      return e.actions;
    });
    // the summary prints whatever failed: every red of the run keeps its line
    const f = /** @type {FilingError | null} */ (failure);
    const text = summary(c, actions, { runId, dry, failed: f?.failed });
    process.stdout.write(`${text}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    if (f) process.exit(f.incomplete ? 2 : 3);
  } catch (error) {
    if (!(error instanceof IncompleteDataError)) throw error;
    const text = `flake-sentry INCOMPLETE DATA for run ${runId}, nothing decided for it: ${error.message}\n`;
    process.stderr.write(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    process.exit(2);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(
      `flake-sentry failed: ${error instanceof Error ? error.stack : String(error)}\n`,
    );
    process.exit(3);
  });
}
