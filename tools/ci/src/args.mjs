// Argument helpers shared by ci:report and ci:sentry; node built-ins only (the sentry's workflow
// installs no dependencies).
import { homedir } from 'node:os';
import { join } from 'node:path';

/** @param {string} s date (`2026-11-24`, midnight UTC) or ISO instant */
export function instant(s) {
  const t = /^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T00:00:00Z` : s;
  if (Number.isNaN(Date.parse(t))) throw new Error(`not a date: ${s}`);
  // a time without a zone parses in the machine's local zone: not reproducible
  if (!/(?:Z|[+-]\d\d:?\d\d)$/i.test(t)) throw new Error(`no time zone: ${s}`);
  return new Date(t).toISOString().replace(/\.000Z$/, 'Z');
}

/** Outside any checkout, so every worktree reads and fills one snapshot. */
export function defaultCacheDir(/** @type {NodeJS.ProcessEnv} */ env) {
  if (env.RIFTY_CI_CACHE) return env.RIFTY_CI_CACHE;
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'rifty', 'ci-throughput');
}
