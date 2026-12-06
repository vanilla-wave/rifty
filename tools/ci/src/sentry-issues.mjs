// flake-sentry's issues: one per signature, labelled `flake-sentry`; its state (every occurrence
// recorded) rides in the body, so a run that died, raced or never ran is healed by the next one
// re-filing the window: a job already recorded is never counted twice. Issues are public: a field
// carries a test id, one assertion line, a branch and run links, never other log bytes, and the
// ADR-0583 scan refuses any write naming an internal host.
import { textScanner } from '../../checks/internal-hosts.mjs';

/**
 * @typedef {import('./sentry.mjs').Occurrence} Occurrence
 * @typedef {{ path: string, prs: number[] } | { why: string }} Introduced
 * @typedef {Omit<Occurrence, 'sig' | 'title'>} Recorded
 * @typedef {{ v: 1, sig: string, title: string, introduced: Introduced | null, occurrences: Recorded[] }} State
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
// the body's last line: a test id quoting a marker earlier in the body is never read as state
const MARK = /<!-- flake-sentry:([A-Za-z0-9_-]+) -->\s*$/;
const KEEP = 200; // occurrences an issue keeps (newest)
const SHOWN = 20;
const DAY = 864e5;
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
      .replace(/\|/g, '\\|');
    const fence = '`'.repeat(Math.max(0, ...[...one.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
    return `${fence} ${one} ${fence}`;
  };
  return { scan, clean, code };
}

/** @param {State} state */
const encode = (state) => Buffer.from(JSON.stringify(state)).toString('base64url');

/** @param {string | null} body @returns {State | null} */
export function stateOf(body) {
  const m = MARK.exec(body ?? '');
  if (!m) return null;
  try {
    const s = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    return s?.v === 1 && typeof s.sig === 'string' && Array.isArray(s.occurrences) ? s : null;
  } catch {
    return null;
  }
}

/** @param {State} s @param {string} now */
export const count7d = (s, now) =>
  s.occurrences.filter((o) => Date.parse(o.at) > Date.parse(now) - 7 * DAY).length;

/**
 * @param {State} s
 * @param {{ now: string, serverUrl: string, repo: string }} o
 * @param {ReturnType<typeof cleaner>} [c]
 */
export function render(s, { now, serverUrl, repo }, { code } = cleaner(undefined)) {
  const occ = [...s.occurrences].sort((a, b) => a.at.localeCompare(b.at));
  const n = count7d(s, now);
  const rules = `${serverUrl}/${repo}/blob/main/docs/process/rules/flake-incidents.md`;
  const runUrl = (/** @type {Recorded} */ o) =>
    `${serverUrl}/${repo}/actions/runs/${o.run}/job/${o.job}`;
  const intro = s.introduced;
  const introText =
    intro === null
      ? 'not a test signature'
      : 'why' in intro
        ? `not resolved: ${intro.why}`
        : intro.prs.length
          ? `${intro.prs.map((p) => `#${p}`).join(', ')} (changed ${code(intro.path)})`
          : `none (${code(intro.path)} unchanged on main)`;
  return [
    `Non-PR red recorded by flake-sentry. What to do: [flake-incidents rules](${rules}).`,
    '',
    '| | |',
    '|---|---|',
    `| signature | ${code(s.sig)} |`,
    `| first seen | ${occ[0]?.at ?? '—'} |`,
    `| last seen | ${occ.at(-1)?.at ?? '—'} |`,
    `| count in 7 days | ${n}${n >= 2 ? ' — **fix first**' : ''} |`,
    `| PRs that changed the test file on main in the 72 h before first seen | ${introText} |`,
    '',
    `### Latest occurrences (${Math.min(SHOWN, occ.length)} of ${occ.length} recorded)`,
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
    `<!-- flake-sentry:${encode(s)} -->`,
  ].join('\n');
}

/**
 * File occurrences: open an issue per new signature, record new jobs on an existing one (body
 * rewritten from state, one comment naming them). Duplicates (two racing runs both opened one)
 * fold into the lowest number and close. A closed issue reopens only on a red of a push to main
 * after it closed: a PR branch may still predate the fix.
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
  /** @type {(a: Action) => Action} */
  const act = (a) => {
    const posted = `${a.title}\n${a.body}`;
    // the last gate before public bytes: every field was cleaned; this proves it
    if (scan(posted).size)
      throw new Error(`flake-sentry: refused to post ${a.kind}: internal host`);
    actions.push(a);
    return a;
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
  for (const { sig: rawSig, title, ...raw } of occurrences) {
    const sig = clean(rawSig);
    titles.set(sig, clean(title));
    const occ = {
      ...raw,
      jobName: clean(raw.jobName),
      branch: clean(raw.branch),
      assertion: raw.assertion === null ? null : clean(raw.assertion),
    };
    want.set(sig, [...(want.get(sig) ?? []), occ]);
  }
  for (const sig of [...new Set([...bySig.keys(), ...want.keys()])].sort()) {
    const found = (bySig.get(sig) ?? []).sort((a, b) => a.issue.number - b.issue.number);
    const [keep, ...dupes] = found;
    /** @type {Map<number, Recorded>} */
    const recorded = new Map();
    for (const f of found) for (const x of f.state.occurrences) recorded.set(x.job, x);
    const fresh = (want.get(sig) ?? []).filter((x) => !recorded.has(x.job));
    if (!fresh.length && !dupes.length) continue;
    for (const x of fresh) recorded.set(x.job, x);
    const all = [...recorded.values()].sort((a, b) => a.at.localeCompare(b.at));
    const first = /** @type {Recorded} */ (all[0]);
    const testId = sig.startsWith('test:') ? sig.slice(5) : null;
    /** @type {State} */
    const state = {
      v: 1,
      sig,
      title: keep?.state.title ?? /** @type {string} */ (titles.get(sig)),
      introduced:
        keep?.state.introduced ?? (testId ? await o.introducedBy(testId, first.at) : null),
      occurrences: all.slice(-KEEP),
    };
    const body = render(state, o, c);
    if (!keep) {
      const title = state.title.slice(0, 240);
      act({ kind: 'create', number: null, title, body });
      await store.create({ title, body });
      continue;
    }
    const n = keep.issue.number;
    const closedAt = keep.issue.state === 'closed' ? keep.issue.closed_at : null;
    const reopen =
      closedAt !== null && fresh.some((x) => x.mainPush && x.at > /** @type {string} */ (closedAt));
    act({ kind: 'update', number: n, title: keep.issue.title, body });
    // state first: a comment lost after it costs a notification, never a recorded red
    await store.update(n, reopen ? { body, state: 'open' } : { body });
    // its occurrences are in the keeper's state now: drop its own, so it is never read again
    for (const d of dupes) {
      const text = `Duplicate of #${n} (two flake-sentry runs raced); its occurrences are recorded there.`;
      act({ kind: 'close', number: d.issue.number, title: d.issue.title, body: text });
      await store.update(d.issue.number, { body: text, state: 'closed' });
    }
    if (fresh.length) {
      const c7 = count7d(state, o.now);
      const text = [
        `Seen again — count in 7 days: ${c7}${c7 >= 2 ? ' (**fix first**)' : ''}.${reopen ? ' Reopened: red on a push to main after this closed.' : closedAt ? ' Closed: these reds are on PR branches that may predate the fix; a red on a push to main reopens it.' : ''}`,
        '',
        ...fresh.map(
          (x) =>
            `- ${x.at} [run ${x.run}](${o.serverUrl}/${o.repo}/actions/runs/${x.run}/job/${x.job}) ${code(x.jobName)} · ${x.event} · ${code(x.branch)}`,
        ),
      ].join('\n');
      act({ kind: 'comment', number: n, title: keep.issue.title, body: text });
      await store.comment(n, text);
    }
  }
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
