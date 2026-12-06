#!/usr/bin/env node
// pnpm ci:report [--from <date|iso>] [--to <date|iso>] [--days 14] [--slots 20]
//   [--cache <dir>] [--refresh] [--details all] [--max-wait <s>] [--quota-floor <calls>]
// Env: GITHUB_API_URL, GITHUB_REPOSITORY (owner/name), GITHUB_TOKEN or GH_TOKEN,
//   RIFTY_CI_CACHE (snapshot dir shared by every worktree; default ~/.cache/rifty/ci-throughput).
// Exit: 0 I1–I5 green, 1 an invariant red or not computed, 2 incomplete data, 3 tool failure.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { IncompleteDataError, QUOTA_FLOOR, createClient } from './github.mjs';
import { buildReport, exitCode, render } from './report.mjs';
import { githubSource } from './source.mjs';

/** @param {string} s date (`2026-11-24`, midnight UTC) or ISO instant */
export function instant(s) {
  const t = /^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T00:00:00Z` : s;
  if (Number.isNaN(Date.parse(t))) throw new Error(`not a date: ${s}`);
  // a time without a zone parses in the machine's local zone: not reproducible
  if (!/(?:Z|[+-]\d\d:?\d\d)$/i.test(t)) throw new Error(`no time zone: ${s}`);
  return new Date(t).toISOString().replace(/\.000Z$/, 'Z');
}

/**
 * Default window: the 14 whole UTC days before today (goal: 14-day rolling window).
 * @param {{ from?: string, to?: string, days: number }} a
 * @param {number} now
 */
export function windowOf(a, now) {
  const today = new Date(now).toISOString().slice(0, 10);
  const to = instant(a.to ?? today);
  const from = a.from
    ? instant(a.from)
    : instant(new Date(Date.parse(to) - a.days * 864e5).toISOString());
  if (from >= to) throw new Error(`empty window ${from} .. ${to}`);
  return { from, to };
}

/** Outside any checkout, so every worktree reads and fills one snapshot. */
export function defaultCacheDir(/** @type {NodeJS.ProcessEnv} */ env) {
  if (env.RIFTY_CI_CACHE) return env.RIFTY_CI_CACHE;
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'rifty', 'ci-throughput');
}

/** @param {string} name @param {string} v */
function count(name, v) {
  const n = Number(v);
  if (!/^\d+$/.test(v) || (n <= 0 && name !== 'quota-floor'))
    throw new Error(`--${name} needs a positive integer, got '${v}'`);
  return n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      days: { type: 'string', default: '14' },
      slots: { type: 'string', default: '20' },
      cache: { type: 'string', default: defaultCacheDir(process.env) },
      refresh: { type: 'boolean', default: false },
      details: { type: 'string', default: '12' },
      'max-wait': { type: 'string', default: '900' },
      'quota-floor': { type: 'string', default: String(QUOTA_FLOOR) },
    },
  });
  const apiUrl = process.env.GITHUB_API_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!apiUrl || !repo || !token) {
    process.stderr.write(
      'ci:report needs GITHUB_API_URL, GITHUB_REPOSITORY (owner/name) and GITHUB_TOKEN or GH_TOKEN\n',
    );
    process.exit(3);
  }
  const { from, to } = windowOf(
    { from: values.from, to: values.to, days: count('days', String(values.days)) },
    Date.now(),
  );
  const client = createClient({
    apiUrl,
    token,
    cacheDir: resolve(String(values.cache)),
    scope: `${from}..${to}`,
    refresh: values.refresh,
    maxWaitMs: count('max-wait', String(values['max-wait'])) * 1000,
    quotaFloor: count('quota-floor', String(values['quota-floor'])),
    onWait: (m) => process.stderr.write(`${m}\n`),
  });
  try {
    const report = await buildReport(githubSource(client, repo), {
      from,
      to,
      slots: count('slots', String(values.slots)),
    });
    const maxDetails =
      values.details === 'all'
        ? Number.POSITIVE_INFINITY
        : count('details', String(values.details));
    process.stdout.write(render(report, { fingerprint: client.fingerprint(), maxDetails }));
    process.exit(exitCode(report));
  } catch (error) {
    if (!(error instanceof IncompleteDataError)) throw error;
    process.stderr.write(`INCOMPLETE DATA, no report: ${error.message}\n`);
    process.exit(2);
  }
}

// any other failure (a bug, an unexpected response, a bad flag) is no verdict either: never 1
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(
      `ci:report failed, no report: ${error instanceof Error ? error.stack : String(error)}\n`,
    );
    process.exit(3);
  });
}
