// GitHub REST client for the throughput report: every response goes through an on-disk snapshot
// (same window + same snapshot → same report), pagination is checked against the API's own
// counts, and a rate limit or server error never turns into a shorter list.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
 * @typedef {{ status: number, headers: { get(name: string): string | null }, text(): Promise<string> }} FetchResponse
 * @typedef {(url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>} Fetch
 * @typedef {{
 *   apiUrl: string, token: string, cacheDir: string,
 *   fetch?: Fetch, sleep?: (ms: number) => Promise<void>, refresh?: boolean,
 *   maxWaitMs?: number, onWait?: (msg: string) => void,
 * }} ClientOptions
 */

/** @param {ClientOptions} options */
export function createClient(options) {
  const {
    apiUrl,
    token,
    cacheDir,
    fetch = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch)),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    refresh = false,
    maxWaitMs = 15 * 60_000,
    onWait = () => {},
  } = options;
  mkdirSync(cacheDir, { recursive: true });
  /** @type {Map<string, string>} path → sha256 of the body the report read */
  const used = new Map();

  /** @param {string} path */
  const cacheFile = (path) =>
    join(cacheDir, `${createHash('sha256').update(path).digest('hex')}.gz`);

  /**
   * One GET; 404/410 → MissingError (cached: a deleted resource stays deleted in the snapshot).
   * @param {string} path API path with query, leading `/`
   * @returns {Promise<{ body: string, link: string | null }>}
   */
  async function get(path) {
    const file = cacheFile(path);
    if (!refresh) {
      /** @type {{ path: string, status: number, body: string, link: string | null } | null} */
      let hit = null;
      try {
        hit = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
      } catch {
        hit = null;
      }
      if (hit && hit.path === path) return settle(hit);
    }
    for (let attempt = 1; ; attempt++) {
      /** @type {FetchResponse} */
      let res;
      try {
        res = await fetch(`${apiUrl}${path}`, {
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${token}`,
            'x-github-api-version': '2022-11-28',
          },
        });
      } catch (error) {
        if (attempt >= MAX_TRIES) throw new IncompleteDataError(`${path}: ${String(error)}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      const status = res.status;
      if (status === 200 || status === 404 || status === 410) {
        const entry = {
          path,
          status,
          body: status === 200 ? await res.text() : '',
          link: res.headers.get('link'),
        };
        writeFileSync(file, gzipSync(JSON.stringify(entry)));
        return settle(entry);
      }
      if (attempt >= MAX_TRIES)
        throw new IncompleteDataError(`${path}: HTTP ${status} after ${attempt} tries`);
      const wait = waitFor(res);
      if (wait === null) throw new IncompleteDataError(`${path}: HTTP ${status} (not retryable)`);
      if (wait > maxWaitMs) {
        throw new IncompleteDataError(
          `${path}: rate limited for ${Math.ceil(wait / 1000)} s (> --max-wait)`,
        );
      }
      onWait(`${path}: HTTP ${status}, waiting ${Math.ceil(wait / 1000)} s`);
      await sleep(wait);
    }
  }

  /** @param {{ path: string, status: number, body: string, link: string | null }} entry */
  function settle(entry) {
    used.set(
      entry.path,
      createHash('sha256').update(`${entry.status}\n${entry.body}`).digest('hex'),
    );
    if (entry.status !== 200) throw new MissingError(entry.path, entry.status);
    return { body: entry.body, link: entry.link };
  }

  /**
   * How long to wait before retrying, or null when the status is not a transient one.
   * Secondary limit: `retry-after`; primary: `x-ratelimit-remaining: 0` until `x-ratelimit-reset`.
   * @param {FetchResponse} res
   */
  function waitFor(res) {
    const after = res.headers.get('retry-after');
    if (after !== null && /^\d+$/.test(after)) return Number(after) * 1000;
    if (
      (res.status === 403 || res.status === 429) &&
      res.headers.get('x-ratelimit-remaining') === '0'
    ) {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      return Number.isFinite(reset) ? Math.max(0, reset * 1000 - Date.now()) + 1000 : 60_000;
    }
    if (res.status === 429) return 60_000;
    if (res.status >= 500) return 5_000;
    return null;
  }

  /**
   * Every item of a paginated list. With `field` (a `{ total_count, <field>: [] }` envelope) the
   * unique ids collected must equal `total_count`; without, a short page that still links `next`
   * is a partial page. Either mismatch is IncompleteDataError.
   * @param {string} path
   * @param {string} [field]
   * @returns {Promise<Array<Record<string, unknown>>>}
   */
  async function list(path, field) {
    const sep = path.includes('?') ? '&' : '?';
    /** @type {Map<unknown, Record<string, unknown>>} */
    const byId = new Map();
    /** @type {number | null} */
    let total = null;
    for (let page = 1; ; page++) {
      const { body, link } = await get(`${path}${sep}per_page=${PER_PAGE}&page=${page}`);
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
      for (const item of items)
        byId.set(item.id ?? item.sha ?? item.filename ?? JSON.stringify(item), item);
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
    return [...byId.values()];
  }

  /** sha256 over every response the report read: the snapshot's identity. */
  function fingerprint() {
    const h = createHash('sha256');
    for (const key of [...used.keys()].sort()) h.update(`${key}\n${used.get(key)}\n`);
    return h.digest('hex').slice(0, 16);
  }

  return { get, list, fingerprint, requests: () => used.size };
}

/** @typedef {ReturnType<typeof createClient>} Client */
