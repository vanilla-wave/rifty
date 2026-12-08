// GitHub REST client for the throughput report: every response goes through an on-disk snapshot
// (same window + same snapshot → same report), pagination is checked against the API's own
// counts, and a rate limit or server error never turns into a shorter list.
// Immutable responses (a finished attempt's jobs, a log, a diff, a commit, a file at a SHA) are
// keyed by path and never re-read; lists that change (runs, PRs, main, runs of a SHA) are keyed by
// `scope` (the window) too and re-read only on `refresh`. The token is shared with other agents:
// no request is sent while its remaining quota is at or under `quotaFloor`.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

/** Data the report cannot be built on: the caller prints it and exits non-zero, no verdict. */
export class IncompleteDataError extends Error {}

/** A definitive non-200 for one resource (404/410): the caller records it as missing. */
export class MissingError extends Error {
  /** @param {string} path @param {number} status */
  constructor(path, status) {
    super(`${path}: HTTP ${status}`);
    this.path = path;
    this.status = status;
  }
}

const PER_PAGE = 100;
const MAX_TRIES = 5;

/**
 * @typedef {{ status: number, headers: { get(name: string): string | null }, text(): Promise<string>, body?: AsyncIterable<Uint8Array> | null }} FetchResponse
 * @typedef {(url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>} Fetch
 * @typedef {{
 *   apiUrl: string, token: string, cacheDir: string, scope: string,
 *   fetch?: Fetch, sleep?: (ms: number) => Promise<void>, refresh?: boolean,
 *   maxWaitMs?: number, onWait?: (msg: string) => void, quotaFloor?: number,
 * }} ClientOptions
 * @typedef {{ volatile?: boolean }} GetOptions volatile = a list that changes over time
 * @typedef {{ path: string, status: number, body: string, link: string | null, date?: string | null }} Entry
 */

/** Calls/h the report leaves to the other agents sharing the token (5000/h for a user token). */
export const QUOTA_FLOOR = 1000;
/** One quota hour's reset differs by ~1 s across replies (06:09:14 vs /rate_limit's :15); hours are 3600 s apart. */
const RESET_SKEW_S = 60;

/** @param {ClientOptions} options */
export function createClient(options) {
  const {
    apiUrl,
    token,
    cacheDir,
    scope,
    fetch = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    refresh = false,
    maxWaitMs = 15 * 60_000,
    onWait = () => {},
    quotaFloor = QUOTA_FLOOR,
  } = options;
  mkdirSync(cacheDir, { recursive: true });
  /** @type {Map<string, string>} cache key → sha256 of the body the report read */
  const used = new Map();
  /** @type {{ remaining: number, reset: number }} */
  const quota = { remaining: Number.POSITIVE_INFINITY, reset: 0 };
  /** @type {Promise<void> | null} */
  let quotaRead = null;
  let inflight = 0; // reserved, not yet answered

  /** @param {string} key */
  const cacheFile = (key) => join(cacheDir, `${createHash('sha256').update(key).digest('hex')}.gz`);

  async function readQuota() {
    /** @type {FetchResponse} */
    let res;
    try {
      res = await fetch(`${apiUrl}/rate_limit`, { headers: headers() });
    } catch (error) {
      throw new IncompleteDataError(`/rate_limit: ${String(error)}, quota unknown`);
    }
    if (res.status === 404) return; // rate limiting disabled (GHES)
    if (res.status !== 200)
      throw new IncompleteDataError(`/rate_limit: HTTP ${res.status}, quota unknown`);
    let core;
    try {
      core = JSON.parse(await res.text()).resources.core;
    } catch (error) {
      throw new IncompleteDataError(`/rate_limit: ${String(error)}, quota unknown`);
    }
    quota.remaining = Number(core.remaining);
    quota.reset = Number(core.reset);
  }

  /**
   * Before a network request: refuse at or under the floor (a rerun with this cache dir resumes from it).
   * Reserves the call at once, so concurrent requests never pass the floor together.
   */
  async function guardQuota() {
    quotaRead ??= readQuota();
    await quotaRead;
    stopAtFloor();
    quota.remaining--;
    inflight++;
  }

  function stopAtFloor() {
    if (quota.remaining <= quotaFloor) {
      throw new IncompleteDataError(
        `token quota ${quota.remaining} ≤ floor ${quotaFloor}: stopped before the next request (resets ${new Date(quota.reset * 1000).toISOString()}); a rerun with this cache dir resumes from it`,
      );
    }
  }

  /**
   * A response's count, less the other requests still reserved, only lowers the budget (a late
   * reply never returns any), unless it belongs to a newer quota hour; a reply from an hour
   * already over (sent before the reset, answered after) never lowers it, and gives back the
   * reservation the new hour's budget held for it.
   * @param {FetchResponse} res
   */
  function noteQuota(res) {
    const left = Number(res.headers.get('x-ratelimit-remaining') ?? Number.NaN);
    const reset = Number(res.headers.get('x-ratelimit-reset') ?? Number.NaN);
    if (!Number.isFinite(left)) return;
    const budget = left - (inflight - 1);
    if (!Number.isFinite(reset) || Math.abs(reset - quota.reset) < RESET_SKEW_S)
      quota.remaining = Math.min(quota.remaining, budget);
    else if (reset > quota.reset) {
      quota.remaining = budget;
      quota.reset = reset;
    }
    // an hour already over: its call was charged there, yet the new hour's budget held it as
    // reserved while it was out — give that back
    else quota.remaining++;
  }

  const headers = () => ({
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'x-github-api-version': '2022-11-28',
  });

  /**
   * One GET; 404/410 → MissingError (cached: a deleted resource stays deleted in the snapshot).
   * @param {string} path API path with query, leading `/`
   * @param {GetOptions} [opts]
   * @returns {Promise<{ body: string, link: string | null, date: string | null }>} date: when GitHub
   *   served it (its `date` header, ISO); null for a snapshot entry kept before dates were recorded
   */
  async function get(path, opts = {}) {
    return request(path, opts.volatile ? `${scope}\n${path}` : path, opts, (res) => res.text());
  }

  /**
   * One GET whose body `read` consumes as a stream (never one string: a body of any size) into a
   * JSON value. The snapshot keeps the value, keyed by path + `version` (`read`'s rules). A throw
   * from `read` (a body cut short or erroring mid-stream) is a failed try (retried, then
   * IncompleteDataError), never a cached value.
   * @template T
   * @param {string} path
   * @param {string} version
   * @param {(res: FetchResponse) => Promise<T>} read
   * @returns {Promise<T>}
   */
  async function reduce(path, version, read) {
    const { body } = await request(path, `${path}\n${version}`, {}, async (res) =>
      JSON.stringify(await read(res)),
    );
    return JSON.parse(body);
  }

  /**
   * @param {string} path
   * @param {string} key cache key
   * @param {GetOptions} opts
   * @param {(res: FetchResponse) => Promise<string>} read a 200's body as the cached string
   */
  async function request(path, key, opts, read) {
    const file = cacheFile(key);
    if (!(refresh && opts.volatile)) {
      /** @type {Entry | null} */
      let hit = null;
      try {
        hit = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
      } catch {
        hit = null;
      }
      if (hit && hit.path === key) return settle(hit);
    }
    for (let attempt = 1; ; attempt++) {
      await guardQuota();
      /** @type {FetchResponse} */
      let res;
      let body = '';
      try {
        res = await fetch(`${apiUrl}${path}`, { headers: headers() });
        noteQuota(res);
        // the body can drop after the headers: same retry as a failed request
        if (res.status === 200) body = await read(res);
      } catch (error) {
        if (attempt >= MAX_TRIES) throw new IncompleteDataError(`${path}: ${String(error)}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      } finally {
        inflight--;
      }
      const status = res.status;
      if (status === 200 || status === 404 || status === 410) {
        const served = Date.parse(res.headers.get('date') ?? '');
        /** @type {Entry} */
        const entry = {
          path: key,
          status,
          body,
          link: res.headers.get('link'),
          date: Number.isFinite(served) ? new Date(served).toISOString() : null,
        };
        // tmp + rename: worktrees share the cache; a reader never sees half a file
        const tmp = `${file}.${process.pid}.tmp`;
        writeFileSync(tmp, gzipSync(JSON.stringify(entry)));
        renameSync(tmp, file);
        return settle(entry);
      }
      if (attempt >= MAX_TRIES)
        throw new IncompleteDataError(`${path}: HTTP ${status} after ${attempt} tries`);
      const wait = await waitFor(res, attempt);
      if (wait === null) throw new IncompleteDataError(`${path}: HTTP ${status} (not retryable)`);
      if (wait > maxWaitMs) {
        throw new IncompleteDataError(
          `${path}: rate limited for ${Math.ceil(wait / 1000)} s (> --max-wait)`,
        );
      }
      stopAtFloor(); // an exhausted token: waiting for its reset would end at the floor anyway
      onWait(`${path}: HTTP ${status}, waiting ${Math.ceil(wait / 1000)} s`);
      await sleep(wait);
    }
  }

  /** @param {Entry} entry */
  function settle(entry) {
    used.set(
      entry.path,
      createHash('sha256')
        .update(`${entry.status}\n${entry.date ?? ''}\n${entry.body}`)
        .digest('hex'),
    );
    if (entry.status !== 200) throw new MissingError(entry.path, entry.status);
    return { body: entry.body, link: entry.link, date: entry.date ?? null };
  }

  /**
   * How long to wait before retrying, or null when the status is not a transient one.
   * Secondary limit: `retry-after`, else ≥ 1 min growing per try (GitHub's guidance); primary:
   * `x-ratelimit-remaining: 0` until `x-ratelimit-reset`.
   * @param {FetchResponse} res
   * @param {number} attempt
   */
  async function waitFor(res, attempt) {
    const after = res.headers.get('retry-after');
    if (after !== null && /^\d+$/.test(after)) return Number(after) * 1000;
    if (
      (res.status === 403 || res.status === 429) &&
      res.headers.get('x-ratelimit-remaining') === '0'
    ) {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      return Number.isFinite(reset) ? Math.max(0, reset * 1000 - Date.now()) + 1000 : 60_000;
    }
    if (
      res.status === 429 ||
      (res.status === 403 && /secondary rate limit/i.test(await res.text().catch(() => '')))
    )
      return 60_000 * 2 ** (attempt - 1);
    if (res.status >= 500) return 5_000;
    return null;
  }

  /**
   * Every item of a paginated list. With `field` (a `{ total_count, <field>: [] }` envelope) the
   * unique ids collected must equal `total_count`; without, a short page that still links `next`
   * is a partial page. Either mismatch is IncompleteDataError.
   * @param {string} path
   * @param {string} [field]
   * @param {GetOptions} [opts]
   * @returns {Promise<Array<Record<string, unknown>>>}
   */
  async function list(path, field, opts = {}) {
    return (await listServed(path, field, opts)).items;
  }

  /**
   * `list`, with when GitHub served it: its earliest page's `date` (null when a page has none).
   * @param {string} path
   * @param {string} [field]
   * @param {GetOptions} [opts]
   * @returns {Promise<{ items: Array<Record<string, unknown>>, served: string | null }>}
   */
  async function listServed(path, field, opts = {}) {
    /** @type {string | null | undefined} */
    let served;
    const sep = path.includes('?') ? '&' : '?';
    /** @type {Map<unknown, Record<string, unknown>>} */
    const byId = new Map();
    /** @type {number | null} */
    let total = null;
    for (let page = 1; ; page++) {
      const { body, link, date } = await get(
        `${path}${sep}per_page=${PER_PAGE}&page=${page}`,
        opts,
      );
      served =
        served === undefined || date === null || (served !== null && date < served) ? date : served;
      const json = JSON.parse(body);
      const items = field ? json[field] : json;
      if (!Array.isArray(items))
        throw new IncompleteDataError(`${path}: page ${page} is not a list`);
      if (field) {
        if (total === null) total = Number(json.total_count);
        else if (Number(json.total_count) !== total) {
          throw new IncompleteDataError(
            `${path}: total_count moved ${total} → ${json.total_count} while paging`,
          );
        }
      }
      // a PR file's `sha` is its blob's: two files with one content are still two files
      for (const item of items)
        byId.set(item.id ?? item.filename ?? item.sha ?? JSON.stringify(item), item);
      const hasNext = link !== null && /rel="next"/.test(link);
      if (field) {
        if (byId.size >= /** @type {number} */ (total)) break;
        // a short page is the last one: still under total_count = items were dropped or doubled
        if (items.length < PER_PAGE) {
          throw new IncompleteDataError(
            `${path}: partial list, ${byId.size} of total_count ${total}`,
          );
        }
      } else if (items.length < PER_PAGE) {
        if (hasNext)
          throw new IncompleteDataError(
            `${path}: page ${page} short (${items.length}) yet links next`,
          );
        break;
      }
    }
    if (field && byId.size !== total) {
      throw new IncompleteDataError(`${path}: ${byId.size} unique items, total_count ${total}`);
    }
    return { items: [...byId.values()], served: served ?? null };
  }

  /** sha256 over every response the report read: the snapshot's identity. */
  function fingerprint() {
    const h = createHash('sha256');
    for (const key of [...used.keys()].sort()) h.update(`${key}\n${used.get(key)}\n`);
    return h.digest('hex').slice(0, 16);
  }

  return { get, reduce, list, listServed, fingerprint, requests: () => used.size };
}

/** @typedef {ReturnType<typeof createClient>} Client */
