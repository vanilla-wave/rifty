import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { IncompleteDataError } from './github.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { collect, introducer } from './sentry.mjs';

// An in-memory GitHub (the API boundary), the window the last 7 days before TO.
const TO = '2026-12-06T00:00:00Z';
const REPO = 'o/r';
const t = (h: number) =>
  new Date(Date.parse(TO) - (7 * 24 - h) * 3600e3).toISOString().replace('.000Z', 'Z');

type Job = {
  id: number;
  name: string;
  run_attempt: number;
  status: string;
  conclusion: string;
  created_at: string;
  started_at: string;
  completed_at: string;
  runner_name: string;
};

function world() {
  // main: m0 before the window. PR heads: p1 and p1b (b1, rebased), p2 (b2), fork f1 — all on m0.
  const anc: Record<string, string[]> = {
    m0: ['m0'],
    p1: ['m0', 'p1'],
    p1b: ['m0', 'p1b'],
    p2: ['m0', 'p2'],
    p3: ['m0', 'p3'],
    f1: ['m0', 'f1'],
    // merge-queue candidate of PR head p1 on main m0 (merge commit: both parents)
    q1: ['m0', 'p1', 'q1'],
    // main moved to m1; PR 5 rebased onto it (p1c) and queued again (q2)
    m1: ['m0', 'm1'],
    p1c: ['m0', 'm1', 'p1c'],
    q2: ['m0', 'm1', 'p1c', 'q2'],
  };
  const runs: Array<Record<string, unknown>> = [];
  const jobs = new Map<number, Job[] | null>();
  const logs = new Map<number, string | null>();
  let id = 1;
  let jid = 1000;
  /** One gating run: `reds` = job name → its log (null: log gone). */
  const run = (
    head: string,
    branch: string,
    h: number,
    reds: Record<string, string | null>,
    o: { event?: string; repo?: string; extra?: string[]; conclusion?: string } = {},
  ) => {
    const rid = id++;
    const mk = (name: string, conclusion: string): Job => ({
      id: jid++,
      name,
      run_attempt: 1,
      status: 'completed',
      conclusion,
      created_at: t(h),
      started_at: t(h),
      completed_at: t(h + 1),
      runner_name: 'r',
    });
    const js = [
      mk('Change scope', 'success'),
      mk('lint-and-typecheck', 'success'),
      ...Object.keys(reds).map((n) => mk(n, 'failure')),
      ...(o.extra ?? []).map((n) => mk(n, o.conclusion ?? 'failure')),
      mk('CI gate', 'failure'),
    ];
    for (const j of js) if (j.name in reds) logs.set(j.id, reds[j.name] ?? null);
    runs.push({
      id: rid,
      workflow: 'CI',
      event: o.event ?? 'pull_request',
      head_sha: head,
      head_branch: branch,
      created_at: t(h),
      run_attempt: 1,
      run_started_at: t(h),
      status: 'completed',
      conclusion: 'failure',
      head_repo: o.repo ?? REPO,
    });
    jobs.set(rid, js);
    return rid;
  };
  const source = {
    runs: async () => runs,
    jobs: async (r: { id: number }) => jobs.get(r.id) ?? null,
    log: async (j: number) => (logs.has(j) ? (logs.get(j) ?? null) : null),
    compare: async (a: string, b: string) => {
      const of = (x: string) => anc[x] ?? [];
      const common = of(a).filter((x) => of(b).includes(x));
      const mb = common.find((c) => common.every((d) => of(c).includes(d))) as string;
      const st = a === b ? 'identical' : of(b).includes(a) ? 'ahead' : 'diverged';
      return { status: st, merge_base: mb, files: [] };
    },
    mainLog: async () => [{ before: '0', after: 'm0', at: t(-48), type: 'branch_creation' }],
    mainCommits: async () => [],
    commit: async (sha: string) => (sha === 'm0' ? { sha, date: t(-48), parents: [] } : null),
    tree: async () => [
      'packages/a/tests/x.test.ts',
      'tests/browser-unit/y.spec.ts',
      'tools/node-parity-runner/cases/fs/c.case.ts',
      'packages/a/tests/twin.test.ts',
      'packages/b/tests/twin.test.ts',
    ],
    fileCommits: async (path: string, _ref: string, since: string, until: string) => {
      expect(Date.parse(until) - Date.parse(since)).toBe(72 * 3600e3);
      return path === 'packages/a/tests/x.test.ts' ? ['c1', 'c2'] : [];
    },
    commitPulls: async (sha: string) => (sha === 'c1' ? [41] : [42, 41]),
    // PR 5 = branch b1, closed (merged): GitHub's run `pull_requests` is empty by now
    pulls: async () => [
      {
        number: 5,
        base_ref: 'main',
        head_ref: 'b1',
        head_sha: 'p1c',
        created_at: t(-10),
        closed_at: t(20),
        merged_at: t(20),
        merge_commit_sha: 'q2',
      },
    ],
  };
  return { run, source, logs };
}

const vitest = (...ids: string[]) =>
  ids
    .map((i) => {
      const [file, ...title] = i.split(' > ');
      return ` FAIL |node| ${file} > ${title.join(' > ')}\nAssertionError: expected 2 to be 1 (${i})\n`;
    })
    .join('');
const pw = (file: string, title: string) =>
  `  1 failed\n    [chromium] › ${file}:3:1 › ${title} \n\n  1) [chromium] › ${file}:3:1 › ${title} ───\n\n    Error: boom\n`;

const X = 'packages/a/tests/x.test.ts > suite > flaky';
const go = (w: ReturnType<typeof world>, runId: number, all = false) =>
  collect(w.source, { repo: REPO, to: TO, runId, all });

describe('flake-sentry: a red test job, by the throughput report rules', () => {
  it('files an id also red on a tree without this diff, with its assertion line', async () => {
    const w = world();
    w.run('p2', 'b2', 1, { 'unit-and-conformance (run)': vitest(X) });
    const r = w.run('p1', 'b1', 5, { 'unit-and-conformance (run)': vitest(X) });
    const c = await go(w, r);
    expect(c.occurrences).toEqual([
      expect.objectContaining({
        sig: `test:${X}`,
        run: r,
        branch: 'b1',
        created: t(5),
        assertion: `AssertionError: expected 2 to be 1 (${X})`,
      }),
    ]);
    expect(c.rows).toEqual([expect.objectContaining({ run: r, what: X })]);
    expect(c.rows[0].outcome).toMatch(/^filed: /);
  });

  it('never files an id red only on its own PR branch, rebased or not (PR-caused)', async () => {
    const w = world();
    w.run('p1', 'b1', 1, { 'unit-and-conformance (run)': vitest(X) });
    const r = w.run('p1b', 'b1', 5, { 'unit-and-conformance (run)': vitest(X) });
    const c = await go(w, r);
    expect(c.occurrences).toEqual([]);
    expect(c.rows).toEqual([
      expect.objectContaining({ run: r, what: X, outcome: expect.stringMatching(/^not filed: /) }),
    ]);
  });

  it('judges each failing id of one job alone: a PR-caused id beside a flaky one stays unfiled', async () => {
    const w = world();
    const mine = 'packages/a/tests/x.test.ts > suite > broken by this PR';
    w.run('p2', 'b2', 1, { 'unit-and-conformance (run)': vitest(X) });
    const r = w.run('p1', 'b1', 5, { 'unit-and-conformance (run)': vitest(X, mine) });
    const c = await go(w, r);
    expect(c.occurrences.map((o: { sig: string }) => o.sig)).toEqual([`test:${X}`]);
    expect(c.rows.find((x: { what: string }) => x.what === mine).outcome).toMatch(/^not filed/);
  });

  it('one signature per test id whatever shard or project ran it', async () => {
    const w = world();
    const y = 'tests/browser-unit/y.spec.ts';
    w.run('p2', 'b2', 1, { 'browser-unit-chromium (2/5)': pw(y, 'boots') });
    const r = w.run('p1', 'b1', 5, { 'browser-unit-chromium (4/5)': pw(y, 'boots') });
    const c = await go(w, r, true);
    expect(new Set(c.occurrences.map((o: { sig: string }) => o.sig))).toEqual(
      new Set([`test:${y} > boots`]),
    );
    expect(c.occurrences).toHaveLength(2);
    expect(c.occurrences[0].assertion).toBe('Error: boom');
  });

  it('a red with its log gone or no failing id is filed unclassified, by reason and lane', async () => {
    const w = world();
    const r = w.run('p1', 'b1', 5, {
      'unit-and-conformance (run)': null,
      'no-coi-chromium (1/2)': 'Error: worker crashed\n',
    });
    const c = await go(w, r);
    expect(c.occurrences.map((o: { sig: string }) => o.sig).sort()).toEqual([
      'unclassified:log-gone:node:run',
      'unclassified:no-id:no-coi-chromium',
    ]);
  });

  it("a fork's run is neither evidence nor filed, and is listed", async () => {
    const w = world();
    const f = w.run('f1', 'b9', 1, { 'unit-and-conformance (run)': vitest(X) }, { repo: 'x/r' });
    const r = w.run('p1', 'b1', 5, { 'unit-and-conformance (run)': vitest(X) });
    // a fork names its own jobs: its logs are never read (no quota a fork can spend)
    const read: number[] = [];
    const log = w.source.log;
    w.source.log = async (j: number) => {
      read.push(j);
      return log(j);
    };
    const c = await go(w, r, true);
    expect(read).toHaveLength(1);
    expect(c.occurrences).toEqual([]);
    expect(c.rows.find((x: { run: number }) => x.run === f).outcome).toMatch(/fork/);
    expect(c.rows.find((x: { run: number }) => x.run === r).outcome).toMatch(/^not filed/);
  });

  it('a red job no lane rule names is listed, never dropped', async () => {
    const w = world();
    const r = w.run('p1', 'b1', 5, {}, { extra: ['perf-bench (prod)'] });
    const c = await go(w, r);
    expect(c.rows).toEqual([
      expect.objectContaining({
        job: 'perf-bench (prod)',
        outcome: expect.stringMatching(/no lane rule/),
      }),
    ]);
  });

  it('a timed-out job no lane rule names (cancelled, gate ran red) is listed, never dropped', async () => {
    const w = world();
    const r = w.run('p1', 'b1', 5, {}, { extra: ['perf-bench (prod)'], conclusion: 'cancelled' });
    const c = await go(w, r);
    expect(c.rows).toEqual([
      expect.objectContaining({
        job: 'perf-bench (prod)',
        outcome: expect.stringMatching(/no lane rule/),
      }),
    ]);
  });

  // Merge queue (ADR-0588): the candidate's run is gating; its red reaches the sentry like a PR's.
  const QUEUE = 'gh-readonly-queue/main/pr-5-m0';
  it("files a merge-queue red also seen on a tree without the candidate's diff", async () => {
    const w = world();
    w.run('p2', 'b2', 1, { 'unit-and-conformance (run)': vitest(X) });
    const r = w.run(
      'q1',
      QUEUE,
      5,
      { 'browser-unit-chromium (3)': vitest(X) },
      { event: 'merge_group' },
    );
    const c = await go(w, r);
    expect(c.occurrences).toEqual([
      expect.objectContaining({ sig: `test:${X}`, run: r, event: 'merge_group', branch: QUEUE }),
    ]);
  });

  it("never files a merge-queue red seen only on its own PR's runs (PR-caused, the PR's tree)", async () => {
    const w = world();
    const pr = w.run('p1', 'b1', 1, { 'unit-and-conformance (run)': vitest(X) });
    const r = w.run(
      'q1',
      QUEUE,
      5,
      { 'unit-and-conformance (run)': vitest(X) },
      { event: 'merge_group' },
    );
    const c = await go(w, r, true);
    expect(c.occurrences).toEqual([]);
    for (const run of [pr, r])
      expect(c.rows.find((x: { run: number }) => x.run === run).outcome).toMatch(/^not filed/);
  });

  it("never files a PR's own red across a rebase and a re-queue, its PR closed since", async () => {
    const w = world();
    // PR 5 (b1): red on its PR run, on its candidate, and on its rebased re-candidate
    const pr = w.run('p1', 'b1', 1, { 'unit-and-conformance (run)': vitest(X) });
    const q1 = w.run(
      'q1',
      QUEUE,
      5,
      { 'unit-and-conformance (run)': vitest(X) },
      { event: 'merge_group' },
    );
    const q2 = w.run(
      'q2',
      'gh-readonly-queue/main/pr-5-m1',
      9,
      { 'unit-and-conformance (run)': vitest(X) },
      { event: 'merge_group' },
    );
    const c = await go(w, q2, true);
    expect(c.occurrences).toEqual([]);
    for (const run of [pr, q1, q2])
      expect(c.rows.find((x: { run: number }) => x.run === run).outcome, String(run)).toMatch(
        /^not filed/,
      );
  });

  it('a run it cannot read is incomplete data (the sentry run goes red), never an empty filing', async () => {
    const w = world();
    await expect(go(w, 999)).rejects.toBeInstanceOf(IncompleteDataError);
  });
});

describe('flake-sentry: who changed the test file before it was first seen', () => {
  it('names the PRs of main commits touching the one path the id resolves to', async () => {
    const w = world();
    const by = introducer(w.source, 'm0');
    expect(await by(X, t(10))).toEqual({ path: 'packages/a/tests/x.test.ts', prs: [41, 42] });
    expect(await by('parity:fs/c.case.ts', t(10))).toEqual({
      path: 'tools/node-parity-runner/cases/fs/c.case.ts',
      prs: [],
    });
  });

  it('an ambiguous or unknown file is not resolved, never guessed', async () => {
    const by = introducer(world().source, 'm0');
    expect(await by('twin.test.ts > a', t(10))).toEqual({
      why: '2 paths of main end with twin.test.ts',
    });
    expect(await by('gone.test.ts > a', t(10))).toEqual({
      why: '0 paths of main end with gone.test.ts',
    });
  });
});
