// flake-sentry's issues: one per signature, labelled `flake-sentry`; its state (every occurrence
// recorded) rides in the body, so a run that died, raced or never ran is healed by the next one
// re-filing the window: a job already recorded is never counted twice. Issues are public: a field
// carries a test id, one assertion line, a branch and run links, never other log bytes, and the
// ADR-0583 scan refuses any write naming an internal host.
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { textScanner } from '../../checks/internal-hosts.mjs';
import { IncompleteDataError } from './github.mjs';

/**
 * @typedef {import('./sentry.mjs').Occurrence} Occurrence
 * @typedef {{ path: string, prs: number[] } | { why: string }} Introduced
 * @typedef {Omit<Occurrence, 'sig' | 'title'>} Recorded
 * @typedef {{
 *   v: 2, sig: string, title: string, introduced: Introduced | null, count: number, first: string,
 *   seen: Array<[job: number, at: number]>, latest: Recorded[],
 * }} State `seen`: every job recorded in the last 8 days (at = epoch s; the window is 7, so a pruned
 *   job is never re-filed), the dedup key and the count; `latest`: the newest shown, in full;
 *   `count`: the 7-day count the body shows (a change re-renders it)
 * @typedef {{ number: number, title: string, body: string | null, state: string, closed_at: string | null }} Issue
 * @typedef {{
 *   list(): Promise<Issue[]>,
 *   create(o: { title: string, body: string }): Promise<number>,
 *   update(n: number, o: { body?: string, state?: 'open' | 'closed' }): Promise<void>,
 *   comment(n: number, body: string): Promise<void>,
 * }} IssueStore
 * @typedef {{ kind: 'create' | 'update' | 'comment' | 'close', number: number | null, title: string, body: string }} Action
 */

export const LABEL = 'flake-sentry';

/** Signatures a run could not file; `actions` = what it did write. */
export class FilingError extends Error {
  /** @param {string[]} failed @param {Action[]} actions @param {boolean} incomplete all for want of data */
  constructor(failed, actions, incomplete) {
    super(`flake-sentry: not filed: ${failed.join('; ')}`);
    this.failed = failed;
    this.actions = actions;
    this.incomplete = incomplete;
  }
}
// the body's last marker: a test id quoting one sits in the table above ours; a note appended
// below it stays ours. `2:` = deflated state; none = v1 (plain JSON, issues before v2)
const MARK = /<!-- flake-sentry:(?:(2):)?([A-Za-z0-9_-]+) -->/g;
const SHOWN = 20;
const DAY_S = 86400;
const BODY_MAX = 65536; // GitHub's issue body limit
const WITHHELD = '(withheld: names an internal host, ADR-0583)';

/**
 * Field cleaning for public bytes. A field naming an internal host is withheld whole (ADR-0583):
 * no partial redaction to get wrong. Code spans for untrusted text in a table cell: one line, no
 * fence it can close, `|` escaped; a mention or `#N` inside code neither notifies nor links.
 * @param {{ length: number, sha256: string }[] | undefined} denied the scan's list (default ADR-0583's)
 */
export function cleaner(denied) {
  const scan = textScanner(denied);
  const clean = (/** @type {string} */ s) => (scan(s).size ? WITHHELD : s);
  const code = (/** @type {string} */ s) => {
    const one = clean(s)
      .replace(/[\r\n]+/g, ' ')
      // a table cell splits at a pipe after an even backslash run: make every run odd
      .replace(/(\\*)\|/g, (_, bs) => `${bs}${bs}\\|`);
    const fence = '`'.repeat(Math.max(0, ...[...one.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
    return `${fence} ${one} ${fence}`;
  };
  return { scan, clean, code };
}

const sec = (/** @type {string} */ at) => Math.floor(Date.parse(at) / 1000);

/** @param {string} json */
const encode = (json) => deflateRawSync(json, { level: 9 }).toString('base64url');

/** @param {string | null} body @returns {State | null} */
export function stateOf(body) {
  const m = [...(body ?? '').matchAll(MARK)].at(-1);
  if (!m) return null;
  try {
    const raw = Buffer.from(/** @type {string} */ (m[2]), 'base64url');
    const s = JSON.parse((m[1] ? inflateRawSync(raw) : raw).toString('utf8'));
    if (typeof s?.sig !== 'string') return null;
    if (s.v === 2 && Array.isArray(s.seen) && Array.isArray(s.latest)) return s;
    if (s.v !== 1 || !Array.isArray(s.occurrences) || !s.occurrences.length) return null;
    /** @type {Recorded[]} */
    const occ = [...s.occurrences].sort((a, b) => a.at.localeCompare(b.at));
    return {
      v: 2,
      sig: s.sig,
      title: s.title,
      introduced: s.introduced,
      count: -1, // never the shown count: re-rendered as v2 on the next run
      first: /** @type {Recorded} */ (occ[0]).at,
      seen: occ.map((o) => [o.job, sec(o.at)]),
      latest: occ.slice(-SHOWN),
    };
  } catch {
    return null;
  }
}

/** The hold rule (flake-incidents §Fix first); a nightly red holds nothing (§Nightly reds). */
const fixFirst = (/** @type {string} */ sig, /** @type {number} */ n) =>
  n >= 2 && !sig.startsWith('nightly:');

/**
 * @param {State} s
 * @param {{ serverUrl: string, repo: string }} o
 * @param {ReturnType<typeof cleaner>} [c]
 */
export function render(s, { serverUrl, repo }, { scan, code } = cleaner(undefined)) {
  const json = JSON.stringify(s);
  // the state rides deflated, where the scan of the posted bytes is blind: scan it here
  if (scan(json).size) throw new Error('flake-sentry: refused to record state: internal host');
  const occ = s.latest;
  const n = s.count;
  const rules = `${serverUrl}/${repo}/blob/main/docs/process/rules/flake-incidents.md`;
  const runUrl = (/** @type {Recorded} */ o) =>
    `${serverUrl}/${repo}/actions/runs/${o.run}/job/${o.job}`;
  const intro = s.introduced;
  const introText =
    intro === null
      ? 'not a test signature'
      : 'why' in intro
        ? `not resolved: ${code(intro.why)}`
        : intro.prs.length
          ? `${intro.prs.map((p) => `#${p}`).join(', ')} (changed ${code(intro.path)})`
          : `none (${code(intro.path)} unchanged on main)`;
  return [
    `Non-PR red recorded by flake-sentry. What to do: [flake-incidents rules](${rules}). Generated: each run rewrites this body; notes go in comments.`,
    '',
    '| | |',
    '|---|---|',
    `| signature | ${code(s.sig)} |`,
    `| first seen | ${s.first} |`,
    `| last seen | ${occ.at(-1)?.at ?? '—'} |`,
    `| count in 7 days | ${n}${fixFirst(s.sig, n) ? ' — **fix first**' : ''} |`,
    `| PRs that changed the test file on main in the 72 h before first seen | ${introText} |`,
    '',
    `### Latest occurrences (${occ.length} newest)`,
    '',
    '| when | job | event · branch | assertion |',
    '|---|---|---|---|',
    ...occ
      .slice(-SHOWN)
      .reverse()
      .map(
        (o) =>
          `| ${o.at} | [run ${o.run} · ${code(o.jobName)}](${runUrl(o)}) | ${o.event} · ${code(o.branch)} | ${o.assertion === null ? '—' : code(o.assertion)} |`,
      ),
    '',
    `<!-- flake-sentry:2:${encode(json)} -->`,
  ].join('\n');
}

/**
 * File occurrences: open an issue per new signature, record new jobs on an existing one (body
 * rewritten from state, one comment naming them). Duplicates (two racing runs both opened one)
 * fold into the lowest number and close. A closed issue reopens only on a red of a push to main or
 * a scheduled run (both main's tree) created after it closed; any other red is recorded (a PR run
 * may test a stale merge ref, or be PR-caused with older evidence).
 * @param {Occurrence[]} occurrences
 * @param {IssueStore} store
 * @param {{
 *   now: string, serverUrl: string, repo: string,
 *   introducedBy(id: string, firstSeen: string): Promise<Introduced>,
 *   denied?: { length: number, sha256: string }[],
 * }} o
 * @returns {Promise<Action[]>}
 */
export async function fileOccurrences(occurrences, store, o) {
  const c = cleaner(o.denied);
  const { scan, clean, code } = c;
  /** @type {Action[]} */
  const actions = [];
  /** @type {(a: Action, write: () => Promise<unknown>) => Promise<void>} */
  const act = async (a, write) => {
    // the last gate before public bytes (an update sends no title): every field was cleaned
    const posted = a.kind === 'create' ? `${a.title}\n${a.body}` : a.body;
    if (scan(posted).size)
      throw new Error(`flake-sentry: refused to post ${a.kind}: internal host`);
    await write();
    actions.push(a); // only what was written: the summary lists it
  };
  /** @type {Map<string, Array<{ issue: Issue, state: State }>>} */
  const bySig = new Map();
  for (const issue of await store.list()) {
    const state = stateOf(issue.body);
    if (state) bySig.set(state.sig, [...(bySig.get(state.sig) ?? []), { issue, state }]);
  }
  /** @type {Map<string, Recorded[]>} */
  const want = new Map();
  /** @type {Map<string, string>} */
  const titles = new Map();
  // cleaned before recording: the state rides base64 in the body, where the final scan is blind
  // a withheld signature keeps its identity as a digest: two such tests stay two issues
  for (const { sig: rawSig, title, ...raw } of occurrences) {
    const sig = scan(rawSig).size
      ? `withheld:${createHash('sha256').update(rawSig).digest('hex').slice(0, 16)}`
      : rawSig;
    titles.set(sig, sig === rawSig ? clean(title) : `${WITHHELD} ${sig}`);
    const occ = {
      ...raw,
      jobName: clean(raw.jobName),
      branch: clean(raw.branch),
      assertion: raw.assertion === null ? null : clean(raw.assertion),
    };
    want.set(sig, [...(want.get(sig) ?? []), occ]);
  }
  const now = sec(o.now);
  // one signature at a time: a refused write (or a body over the limit) fails the run loudly
  // after the others are filed; the next run re-files the window
  /** @param {string} sig */
  const fileSig = async (sig) => {
    const found = (bySig.get(sig) ?? []).sort((a, b) => a.issue.number - b.issue.number);
    const [keep, ...dupes] = found;
    /** @type {Map<number, number>} */
    const seen = new Map();
    /** @type {Map<number, Recorded>} */
    const shown = new Map();
    let first = '';
    for (const { state: s } of found) {
      for (const [job, at] of s.seen) seen.set(job, at);
      for (const x of s.latest) shown.set(x.job, x);
      if (!first || s.first < first) first = s.first;
    }
    /** @type {Recorded[]} */
    const fresh = [];
    for (const x of want.get(sig) ?? []) {
      if (seen.has(x.job)) continue;
      seen.set(x.job, sec(x.at));
      shown.set(x.job, x);
      fresh.push(x);
      if (!first || x.at < first) first = x.at;
    }
    fresh.sort((a, b) => a.at.localeCompare(b.at));
    for (const [job, at] of seen) if (at <= now - 8 * DAY_S) seen.delete(job);
    const count = [...seen.values()].filter((at) => at > now - 7 * DAY_S).length;
    if (!fresh.length && !dupes.length && keep?.state.count === count) return;
    const testId = sig.startsWith('test:')
      ? sig.slice(5)
      : sig.startsWith('nightly:') && !sig.startsWith('nightly:job:')
        ? sig.slice(8)
        : null;
    /** @param {Introduced} i @returns {Introduced} */
    const cleanIntro = (i) =>
      'why' in i ? { why: clean(i.why) } : { path: clean(i.path), prs: i.prs };
    /** @type {State} */
    const state = {
      v: 2,
      sig,
      title: keep?.state.title ?? /** @type {string} */ (titles.get(sig)),
      introduced:
        keep?.state.introduced ??
        (testId
          ? cleanIntro(await o.introducedBy(testId, first))
          : sig.startsWith('withheld:')
            ? { why: 'test id withheld (ADR-0583)' }
            : null),
      count,
      first,
      seen: [...seen].sort((a, b) => a[1] - b[1] || a[0] - b[0]),
      latest: [...shown.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-SHOWN),
    };
    const body = render(state, o, c);
    if (body.length > BODY_MAX)
      throw new Error(`flake-sentry: ${sig}: body ${body.length} chars, over GitHub's limit`);
    if (!keep) {
      const title = state.title.slice(0, 240);
      await act({ kind: 'create', number: null, title, body }, () => store.create({ title, body }));
      return;
    }
    const n = keep.issue.number;
    const closedAt = keep.issue.state === 'closed' ? keep.issue.closed_at : null;
    const reopen =
      closedAt !== null &&
      fresh.some(
        (x) =>
          (x.event === 'push' || x.event === 'schedule') &&
          x.branch === 'main' &&
          x.created > /** @type {string} */ (closedAt),
      );
    // state first: a comment lost after it costs a notification, never a recorded red
    await act({ kind: 'update', number: n, title: keep.issue.title, body }, () =>
      store.update(n, reopen ? { body, state: 'open' } : { body }),
    );
    // its occurrences are in the keeper's state now: drop its own, so it is never read again
    for (const d of dupes) {
      const text = `Duplicate of #${n} (two flake-sentry runs raced); its occurrences are recorded there.`;
      await act({ kind: 'close', number: d.issue.number, title: d.issue.title, body: text }, () =>
        store.update(d.issue.number, { body: text, state: 'closed' }),
      );
    }
    if (fresh.length) {
      const text = [
        `Seen again — count in 7 days: ${count}${fixFirst(sig, count) ? ' (**fix first**)' : ''}.${reopen ? ' Reopened: red on main (a push or the nightly) created after this closed (fix incomplete).' : closedAt ? ' Closed: recorded only (a run created before the close, or a PR run: stale merge ref or PR-caused); a red on main (a push or the nightly) created after the close reopens it.' : ''}`,
        '',
        ...fresh
          .slice(-SHOWN)
          .map(
            (x) =>
              `- ${x.at} [run ${x.run}](${o.serverUrl}/${o.repo}/actions/runs/${x.run}/job/${x.job}) ${code(x.jobName)} · ${x.event} · ${code(x.branch)}`,
          ),
        ...(fresh.length > SHOWN ? [`- … and ${fresh.length - SHOWN} earlier`] : []),
      ].join('\n');
      await act({ kind: 'comment', number: n, title: keep.issue.title, body: text }, () =>
        store.comment(n, text),
      );
    }
  };
  /** @type {string[]} */
  const failed = [];
  let incomplete = true;
  for (const sig of [...new Set([...bySig.keys(), ...want.keys()])].sort())
    await fileSig(sig).catch((/** @type {unknown} */ e) => {
      incomplete &&= e instanceof IncompleteDataError;
      failed.push(`${sig}: ${e instanceof Error ? e.message : String(e)}`);
    });
  if (failed.length) throw new FilingError(failed, actions, incomplete);
  return actions;
}

/**
 * A store that reads the real issues and writes nothing: the dry mode's.
 * @param {IssueStore} store
 * @returns {IssueStore}
 */
export function dryStore(store) {
  let next = -1;
  return {
    list: () => store.list(),
    create: async () => next--,
    update: async () => {},
    comment: async () => {},
  };
}

/**
 * GitHub issues of one repo, label `flake-sentry`. Any non-2xx throws: the run goes red and the
 * next one re-files the window.
 * @param {{ apiUrl: string, token: string, repo: string, fetch?: typeof globalThis.fetch }} o
 * @returns {IssueStore}
 */
export function githubIssues({ apiUrl, token, repo, fetch = globalThis.fetch }) {
  const base = `/repos/${repo}`;
  /** @param {string} method @param {string} path @param {unknown} [body] */
  async function call(method, path, body) {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res;
  }
  /** @param {string} method @param {string} path @param {unknown} [body] */
  async function ok(method, path, body) {
    const res = await call(method, path, body);
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
    return res.json();
  }
  let labelled = false;
  return {
    async list() {
      /** @type {Issue[]} */
      const out = [];
      for (let page = 1; ; page++) {
        const items = await ok(
          'GET',
          `${base}/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`,
        );
        for (const i of items) if (!i.pull_request) out.push(i);
        if (items.length < 100) return out;
      }
    },
    async create({ title, body }) {
      if (!labelled) {
        const res = await call('POST', `${base}/labels`, { name: LABEL, color: 'b60205' });
        // 422: the label exists
        if (!res.ok && res.status !== 422) throw new Error(`POST labels: HTTP ${res.status}`);
        labelled = true;
      }
      return (await ok('POST', `${base}/issues`, { title, body, labels: [LABEL] })).number;
    },
    async update(n, patch) {
      await ok('PATCH', `${base}/issues/${n}`, patch);
    },
    async comment(n, body) {
      await ok('POST', `${base}/issues/${n}/comments`, { body });
    },
  };
}
