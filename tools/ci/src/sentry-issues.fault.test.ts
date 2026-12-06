import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { dryStore, fileOccurrences, githubIssues, stateOf } from './sentry-issues.mjs';

// An in-memory GitHub issues API (the network boundary); the sentry's filing logic is real.
type Issue = {
  number: number;
  title: string;
  body: string | null;
  state: string;
  closed_at: string | null;
};
function issuesApi() {
  const issues: Issue[] = [];
  const comments: Array<{ n: number; body: string }> = [];
  let fail: string | null = null;
  const guard = (op: string) => {
    if (fail === op) throw new Error(`${op}: HTTP 403 (rate limited)`);
  };
  const store = {
    list: async () => {
      guard('list');
      return issues.map((i) => ({ ...i }));
    },
    create: async ({ title, body }: { title: string; body: string }) => {
      guard('create');
      // a yield between the read and the write: what lets two runs race
      await new Promise((r) => setTimeout(r, 1));
      const n = issues.length + 1;
      issues.push({ number: n, title, body, state: 'open', closed_at: null });
      return n;
    },
    update: async (n: number, p: { body?: string; state?: string }) => {
      guard('update');
      const i = issues.find((x) => x.number === n) as Issue;
      if (p.body !== undefined) i.body = p.body;
      if (p.state) {
        i.closed_at = p.state === 'closed' ? NOW : null;
        i.state = p.state;
      }
    },
    comment: async (n: number, body: string) => {
      guard('comment');
      comments.push({ n, body });
    },
  };
  const failOn = (op: string | null) => {
    fail = op;
  };
  const issue = (i: number) => issues[i] as Issue;
  return { issues, issue, comments, store, failOn };
}

const NOW = '2026-12-06T00:00:00Z';
const h = (x: number) => new Date(Date.parse(NOW) - x * 3600e3).toISOString().replace('.000Z', 'Z');
const ID = 'packages/a/tests/x.test.ts > suite > flaky';
let jobs = 1;
const occ = (at: string, o: Record<string, unknown> = {}) => ({
  sig: `test:${ID}`,
  title: `flake: ${ID}`,
  job: jobs++,
  jobName: 'unit-and-conformance (run)',
  run: 77,
  attempt: 1,
  at,
  event: 'pull_request',
  branch: 'b1',
  mainPush: false,
  assertion: 'AssertionError: expected 2 to be 1',
  ...o,
});
const opts = (o: Record<string, unknown> = {}) => ({
  now: NOW,
  serverUrl: 'https://git.test',
  repo: 'o/r',
  introducedBy: async () => ({ path: 'packages/a/tests/x.test.ts', prs: [41] }),
  ...o,
});
const recorded = (i: Issue) => stateOf(i.body).occurrences.map((x: { job: number }) => x.job);

describe('flake-sentry issues: one per signature, opened then bumped', () => {
  it('opens one issue, then bumps it: count in 7 days, fix first at 2, a comment per new red', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    await fileOccurrences([a], api.store, opts());
    expect(api.issues).toHaveLength(1);
    expect(api.issue(0).title).toBe(`flake: ${ID}`);
    expect(api.issue(0).body).toContain('| count in 7 days | 1 |');
    expect(api.issue(0).body).toContain('#41');
    const b = occ(h(2), { run: 78 });
    await fileOccurrences([a, b], api.store, opts());
    expect(api.issues).toHaveLength(1);
    expect(api.issue(0).body).toContain('| count in 7 days | 2 — **fix first** |');
    expect(api.issue(0).body).toContain(`| first seen | ${h(30)} |`);
    expect(api.comments).toEqual([{ n: 1, body: expect.stringContaining('[run 78]') }]);
    expect(recorded(api.issue(0))).toEqual([a.job, b.job]);
  });

  it('re-filing what is recorded writes nothing (a re-run window never double counts)', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    await fileOccurrences([a], api.store, opts());
    expect(await fileOccurrences([a], api.store, opts())).toEqual([]);
  });

  it('two runs racing both open one: the next run folds them into the lowest, once', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    const b = occ(h(20), { run: 78 });
    await Promise.all([
      fileOccurrences([a], api.store, opts()),
      fileOccurrences([b], api.store, opts()),
    ]);
    expect(api.issues).toHaveLength(2);
    await fileOccurrences([], api.store, opts());
    expect(api.issue(0).state).toBe('open');
    expect(recorded(api.issue(0)).sort()).toEqual([a.job, b.job].sort());
    expect(api.issue(1)).toMatchObject({ state: 'closed', body: expect.stringContaining('#1') });
    expect(stateOf(api.issue(1).body)).toBeNull();
    expect(await fileOccurrences([a, b], api.store, opts())).toEqual([]);
  });

  it('a write the API refuses fails the run and loses nothing: the next run records it', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    await fileOccurrences([a], api.store, opts());
    const b = occ(h(2), { run: 78 });
    api.failOn('update');
    await expect(fileOccurrences([a, b], api.store, opts())).rejects.toThrow(/403/);
    api.failOn(null);
    await fileOccurrences([a, b], api.store, opts());
    expect(recorded(api.issue(0))).toEqual([a.job, b.job]);
  });

  it('a lost comment costs a notification, never a recorded red (state is written first)', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    const b = occ(h(2), { run: 78 });
    api.failOn('comment');
    await expect(fileOccurrences([b], api.store, opts())).rejects.toThrow(/403/);
    expect(recorded(api.issue(0))).toContain(b.job);
  });

  it('a closed issue: PR-branch reds are recorded unreopened; a push to main after the close reopens it', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    await api.store.update(1, { state: 'closed' }); // closed at NOW − 0 h
    api.issue(0).closed_at = h(10);
    await fileOccurrences([occ(h(5), { run: 80 })], api.store, opts());
    expect(api.issue(0).state).toBe('closed');
    expect(api.comments.at(-1)?.body).toMatch(/may predate the fix/);
    await fileOccurrences(
      [occ(h(4), { run: 81, branch: 'main', event: 'push', mainPush: true })],
      api.store,
      opts(),
    );
    expect(api.issue(0).state).toBe('open');
    expect(api.comments.at(-1)?.body).toMatch(/Reopened/);
  });

  it('a dry run reads the real issues and writes none', async () => {
    const api = issuesApi();
    const actions = await fileOccurrences([occ(h(3))], dryStore(api.store), opts());
    expect(actions.map((a: { kind: string }) => a.kind)).toEqual(['create']);
    expect(api.issues).toEqual([]);
  });
});

describe('flake-sentry issues are public: untrusted text stays inert', () => {
  it('a test id or branch cannot break the table, close its code span, mention or spoof the state', async () => {
    const api = issuesApi();
    const evil = 'a.test.ts > x | `` @someone #1 <!-- flake-sentry:AAAA -->\n## injected';
    await fileOccurrences(
      [occ(h(3), { sig: `test:${evil}`, title: `flake: ${evil}`, branch: '`@b|r` ' })],
      api.store,
      opts({ introducedBy: async () => ({ why: 'x' }) }),
    );
    const body = api.issue(0).body as string;
    expect(body).toContain(
      '``` test:a.test.ts > x \\| `` @someone #1 <!-- flake-sentry:AAAA --> ## injected ```',
    );
    expect(body).not.toMatch(/\n## injected/);
    expect(body).toContain('`` `@b\\|r`  ``');
    expect(stateOf(body).sig).toBe(`test:${evil}`);
  });

  it('a field naming an internal host is withheld, in the table and in the recorded state (ADR-0583)', async () => {
    const api = issuesApi();
    const label = 'corp-mirror';
    const denied = [
      { length: label.length, sha256: createHash('sha256').update(label).digest('hex') },
    ];
    await fileOccurrences(
      [occ(h(3), { assertion: `fetch failed: https://npm.${label}.example/pkg` })],
      api.store,
      opts({ denied }),
    );
    const body = api.issue(0).body as string;
    expect(body).toContain('withheld: names an internal host');
    expect(JSON.stringify(stateOf(body))).not.toContain(label);
    expect(body).not.toContain(label);
  });
});

describe('flake-sentry issues: the GitHub adapter', () => {
  it('lists only labelled issues (no PRs), pages to the end, and throws on a refused write', async () => {
    const calls: string[] = [];
    const page = (n: number, len: number) =>
      Array.from({ length: len }, (_, i) => ({ number: n * 100 + i, body: '', state: 'open' }));
    const fetch = async (url: string, init: { method: string }) => {
      calls.push(`${init.method} ${url}`);
      const ok = (json: unknown, status = 200) => ({
        ok: status < 300,
        status,
        json: async () => json,
      });
      if (url.includes('/issues?')) {
        const p = Number(new URL(url).searchParams.get('page'));
        return ok(p === 1 ? [...page(1, 99), { number: 7, pull_request: {} }] : page(2, 3));
      }
      if (url.endsWith('/labels')) return ok({}, 422);
      return ok({}, 403);
    };
    const store = githubIssues({ apiUrl: 'https://api.test', token: 't', repo: 'o/r', fetch });
    const list = await store.list();
    expect(list).toHaveLength(102);
    expect(list.some((i: { number: number }) => i.number === 7)).toBe(false);
    expect(calls[0]).toBe(
      'GET https://api.test/repos/o/r/issues?labels=flake-sentry&state=all&per_page=100&page=1',
    );
    await expect(store.create({ title: 'x', body: 'y' })).rejects.toThrow(
      /POST .*issues: HTTP 403/,
    );
  });
});
