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
  created: at,
  event: 'pull_request',
  branch: 'b1',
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
const recorded = (i: Issue) => stateOf(i.body).seen.map(([job]: [number, number]) => job);
const deny = (label: string) => [
  { length: label.length, sha256: createHash('sha256').update(label).digest('hex') },
];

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

  it('a refused write fails the run after the other signatures are filed', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    const other = 'packages/a/tests/x.test.ts > suite > other';
    api.failOn('update');
    await expect(
      fileOccurrences(
        [occ(h(2), { run: 78 }), occ(h(2), { sig: `test:${other}`, title: `flake: ${other}` })],
        api.store,
        opts(),
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(
        /not filed: test:packages\/a\/tests\/x.test.ts > suite > flaky: .*403/,
      ),
      // what was written rides the error: the run summary still lists it
      actions: [expect.objectContaining({ kind: 'create', title: `flake: ${other}` })],
      incomplete: false,
    });
    expect(api.issues.map((i) => i.title)).toEqual([`flake: ${ID}`, `flake: ${other}`]);
  });

  it('a lost comment costs a notification, never a recorded red (state is written first)', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    const b = occ(h(2), { run: 78 });
    api.failOn('comment');
    await expect(fileOccurrences([b], api.store, opts())).rejects.toThrow(/403/);
    expect(recorded(api.issue(0))).toContain(b.job);
  });

  it('a closed issue reopens only on a red of a push to main created after the close; any other red is recorded', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    await api.store.update(1, { state: 'closed' });
    api.issue(0).closed_at = h(10);
    // a PR run created after the close may test a stale merge ref, or be PR-caused: recorded only
    await fileOccurrences([occ(h(5), { run: 80, created: h(6) })], api.store, opts());
    expect(api.issue(0).state).toBe('closed');
    expect(api.comments.at(-1)?.body).toMatch(/recorded only/);
    // a same-repo PR from main into another branch: head branch main, event pull_request
    await fileOccurrences(
      [occ(h(5), { branch: 'main', run: 79, created: h(6) })],
      api.store,
      opts(),
    );
    expect(api.issue(0).state).toBe('closed');
    // a push to main created before the close (its tree predates the fix): recorded only
    const main = { branch: 'main', event: 'push' };
    await fileOccurrences([occ(h(5), { ...main, run: 81, created: h(11) })], api.store, opts());
    expect(api.issue(0).state).toBe('closed');
    await fileOccurrences([occ(h(4), { ...main, run: 82, created: h(5) })], api.store, opts());
    expect(api.issue(0).state).toBe('open');
    expect(api.comments.at(-1)?.body).toMatch(/Reopened/);
  });

  it('a closed nightly issue reopens on a scheduled red on main created after the close', async () => {
    const api = issuesApi();
    const n = {
      sig: 'nightly:x.spec.ts > t',
      title: 'nightly red: x.spec.ts > t',
      event: 'schedule',
      branch: 'main',
    };
    await fileOccurrences([occ(h(30), n)], api.store, opts());
    // a second night: counted, no hold (the nightly gates nothing, §Nightly reds)
    await fileOccurrences([occ(h(20), { ...n, run: 80, created: h(21) })], api.store, opts());
    expect(api.issue(0).body).toContain('| count in 7 days | 2 |');
    expect(api.comments.at(-1)?.body).not.toMatch(/fix first/);
    await api.store.update(1, { state: 'closed' });
    api.issue(0).closed_at = h(10);
    // a night that started before the close ran the old tree: recorded only
    await fileOccurrences([occ(h(9), { ...n, run: 90, created: h(11) })], api.store, opts());
    expect(api.issue(0).state).toBe('closed');
    await fileOccurrences([occ(h(4), { ...n, run: 91, created: h(5) })], api.store, opts());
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

describe('flake-sentry issues: state that holds for any window', () => {
  it("a window of 3000 reds of one signature: the body stays under GitHub's 65536 and replays write nothing", async () => {
    const api = issuesApi();
    const many = Array.from({ length: 3000 }, (_, i) =>
      occ(h(1 + (i % 160)), {
        run: 1000 + i,
        assertion: `AssertionError: ${'x'.repeat(190)} ${i}`,
      }),
    );
    await fileOccurrences(many, api.store, opts());
    expect((api.issue(0).body as string).length).toBeLessThanOrEqual(65536);
    expect(recorded(api.issue(0))).toHaveLength(3000);
    expect(api.issue(0).body).toContain('| count in 7 days | 3000 — **fix first** |');
    expect(await fileOccurrences(many, api.store, opts())).toEqual([]);
  });

  it('the count decays with time: the body is refreshed, no comment posted', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    const b = occ(h(2), { run: 78 });
    await fileOccurrences([a, b], api.store, opts());
    expect(api.issue(0).body).toContain('| count in 7 days | 2 — **fix first** |');
    const later = new Date(Date.parse(NOW) + 6 * 864e5).toISOString().replace('.000Z', 'Z');
    const actions = await fileOccurrences([], api.store, opts({ now: later }));
    expect(actions.map((x: { kind: string }) => x.kind)).toEqual(['update']);
    expect(api.issue(0).body).toContain('| count in 7 days | 1 |');
    expect(api.issue(0).body).toContain(`| first seen | ${h(30)} |`);
    expect(api.comments).toEqual([]);
    expect(await fileOccurrences([], api.store, opts({ now: later }))).toEqual([]);
  });

  it('a note a person appends under the state does not split the signature', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    await fileOccurrences([a], api.store, opts());
    api.issue(0).body += '\n\nCause: OOM on the runner (manager)';
    const b = occ(h(2), { run: 78 });
    await fileOccurrences([a, b], api.store, opts());
    expect(api.issues).toHaveLength(1);
    expect(recorded(api.issue(0))).toEqual([a.job, b.job]);
  });

  it('an issue written by the first version (state v1, #547) is read, not duplicated', async () => {
    const api = issuesApi();
    const a = occ(h(30));
    const { sig, title, ...rec } = a;
    const v1 = { v: 1, sig, title, introduced: null, occurrences: [rec] };
    const enc = Buffer.from(JSON.stringify(v1)).toString('base64url');
    api.issues.push({
      number: 1,
      title,
      body: `old\n\n<!-- flake-sentry:${enc} -->`,
      state: 'open',
      closed_at: null,
    });
    const b = occ(h(2), { run: 78 });
    await fileOccurrences([a, b], api.store, opts());
    expect(api.issues).toHaveLength(1);
    expect(recorded(api.issue(0))).toEqual([a.job, b.job]);
    expect(api.comments).toHaveLength(1);
  });

  it('one job seen twice under one signature is one red, in the state and the comment', async () => {
    const api = issuesApi();
    await fileOccurrences([occ(h(30))], api.store, opts());
    const b = occ(h(2), { run: 78 });
    await fileOccurrences([b, { ...b }], api.store, opts());
    expect(recorded(api.issue(0))).toHaveLength(2);
    expect(api.comments[0]?.body.match(/\[run 78\]/g)).toHaveLength(1);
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

  it('a backslash before a pipe cannot unescape it: the cell and its code span hold', async () => {
    const api = issuesApi();
    await fileOccurrences(
      [occ(h(3), { branch: 'b \\| @x' })],
      api.store,
      opts({ introducedBy: async () => ({ why: '0 paths of main end with @someone/x.test.ts' }) }),
    );
    const body = api.issue(0).body as string;
    expect(body).toContain('` b \\\\\\| @x `');
    expect(body).toContain('not resolved: ` 0 paths of main end with @someone/x.test.ts `');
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

  it('two test ids naming an internal host stay two signatures, both withheld', async () => {
    const api = issuesApi();
    const label = 'corp-mirror';
    const ids = [`a.test.ts > ${label} one`, `a.test.ts > ${label} two`];
    await fileOccurrences(
      ids.map((id) => occ(h(3), { sig: `test:${id}`, title: `flake: ${id}` })),
      api.store,
      opts({ denied: deny(label) }),
    );
    expect(api.issues).toHaveLength(2);
    for (const i of api.issues) {
      expect(`${i.title}\n${i.body}\n${JSON.stringify(stateOf(i.body))}`).not.toContain(label);
    }
  });

  it('the path the introducer resolves is withheld in the recorded state too', async () => {
    const api = issuesApi();
    const label = 'corp-mirror';
    await fileOccurrences(
      [occ(h(3))],
      api.store,
      opts({
        denied: deny(label),
        introducedBy: async () => ({ path: `packages/${label}/tests/x.test.ts`, prs: [41] }),
      }),
    );
    const body = api.issue(0).body as string;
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
