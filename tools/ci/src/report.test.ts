import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { classifyReds, quantile } from './invariants.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { readLog } from './log-reader.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { buildReport, exitCode, render } from './report.mjs';

// An in-memory GitHub: the API boundary, not the report. Times are minutes after 2026-12-01T00:00Z.
const t = (min: number) =>
  new Date(Date.parse('2026-12-01T00:00:00Z') + min * 60_000).toISOString().replace('.000Z', 'Z');
const FROM = t(0);
const TO = t(24 * 60);

type Job = {
  id: number;
  name: string;
  run_attempt: number;
  status: string;
  conclusion: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  runner_name: string | null;
};
type Run = {
  id: number;
  workflow: string;
  event: string;
  head_sha: string;
  head_branch: string;
  created_at: string;
  run_attempt: number;
  run_started_at?: string;
  status: string;
  conclusion: string | null;
  updated_at?: string;
  read_at?: string | null;
};

let nextJob = 1000;
function job(
  name: string,
  start: number,
  mins: number,
  conclusion: string | null,
  attempt = 1,
  runner = true,
): Job {
  return {
    id: nextJob++,
    name,
    run_attempt: attempt,
    status: 'completed',
    conclusion,
    created_at: t(start),
    started_at: runner ? t(start) : t(start + mins),
    completed_at: t(start + mins),
    runner_name: runner ? 'GitHub Actions 1' : null,
  };
}

/** A full CI run: lint, node, one browser job, gate; overrides by job name. */
function ciJobs(start: number, o: Record<string, string> = {}, attempt = 1): Job[] {
  const c = (n: string, d: string) => o[n] ?? d;
  return [
    job('Change scope', start, 1, 'success', attempt),
    job('lint-and-typecheck', start + 1, 5, c('lint-and-typecheck', 'success'), attempt),
    job(
      'unit-and-conformance (run)',
      start + 1,
      30,
      c('unit-and-conformance (run)', 'success'),
      attempt,
    ),
    job(
      'browser-unit-chromium (suite)',
      start + 1,
      40,
      c('browser-unit-chromium (suite)', 'success'),
      attempt,
    ),
    job('CI gate', start + 41, 1, c('CI gate', 'success'), attempt),
  ];
}

function world() {
  const runs: Run[] = [];
  const jobs = new Map<number, Job[] | null>();
  const logs = new Map<number, string | null>();
  const pulls: Array<Record<string, unknown>> = [];
  const files = new Map<number, Array<{ filename: string; patch: string | null }> | null>();
  const journal: Array<{ pr: number; run: number; job: number; void: boolean }> = []; // ci:rerun markers
  // main: m0 (before the window) ← m1 (merge of #1) ← m2 (direct push)
  const chain = [
    { sha: 'm0', date: t(-60), parents: [] as string[] },
    { sha: 'm1', date: t(100), parents: ['m0', 'p1'] },
    { sha: 'm2', date: t(300), parents: ['m1'] },
  ];
  // main's ref updates, oldest first: m0 before the window, m1 (PR #1's merge), m2 pushed at t(300)
  const pushes: Array<{ after: string; at?: string; type?: string }> = [
    { after: 'm0' },
    { after: 'm1', at: t(100) },
    { after: 'm2', at: t(300) },
  ];
  // ancestry: commit → its ancestors (itself included)
  const anc: Record<string, string[]> = {
    m0: ['m0'],
    m1: ['m0', 'm1', 'p1'],
    m2: ['m0', 'm1', 'm2', 'p1'],
    p1: ['m0', 'p1'],
    p2: ['m0', 'p2'],
    p3: ['m0', 'm1', 'p1', 'p3'],
    p4: ['m0', 'm1', 'm2', 'p1', 'p4'],
  };
  const mergeBase = (a: string, b: string) => {
    const common = anc[a].filter((x) => anc[b].includes(x));
    return common.find((c) => common.every((d) => anc[c].includes(d))) as string;
  };
  let sid = 1;
  const add = (r: Partial<Run>, js: Job[] | null) => {
    const run: Run = {
      id: sid++,
      workflow: 'CI',
      event: 'pull_request',
      head_sha: 'p1',
      head_branch: 'b1',
      created_at: js?.[0]?.created_at ?? FROM,
      run_attempt: 1,
      status: 'completed',
      conclusion: 'success',
      ...r,
    };
    runs.push(run);
    jobs.set(run.id, js);
    return run;
  };
  const source = {
    runs: async () => runs,
    jobs: async (r: { id: number }) => jobs.get(r.id) ?? null,
    log: async (id: number) => {
      const t = logs.get(id);
      return t == null ? null : readLog(t);
    },
    pulls: async () => pulls.map((p) => ({ base_ref: 'main', ...p })),
    pullFiles: async ({ number: n }: { number: number }) =>
      files.has(n) ? files.get(n) : [{ filename: 'packages/x/src/a.ts', patch: '' }],
    compare: async (a: string, b: string) => {
      if (!anc[a] || !anc[b]) return null;
      const st =
        a === b
          ? 'identical'
          : anc[b].includes(a)
            ? 'ahead'
            : anc[a].includes(b)
              ? 'behind'
              : 'diverged';
      return {
        status: st,
        merge_base: mergeBase(a, b),
        files: anc[b].filter((x) => !anc[a].includes(x)).map((x) => `${x}.ts`),
      };
    },
    // the activity log, newest first; a PR merge moves main at its merged_at
    mainLog: async (since: string) => {
      const at = (p: { after: string; at?: string }) =>
        (pulls.find((x) => x.merge_commit_sha === p.after)?.merged_at as string | undefined) ??
        (p.at as string);
      const log = pushes.map((p, i) => ({
        before: i ? pushes[i - 1].after : '0000000000',
        after: p.after,
        at: at(p),
        type: !i
          ? 'branch_creation'
          : p.type
            ? p.type
            : pulls.some((x) => x.merge_commit_sha === p.after)
              ? 'pr_merge'
              : 'push',
      }));
      log.reverse();
      const cut = log.findIndex((u) => u.at < since);
      return cut < 0 ? log : log.slice(0, cut + 1);
    },
    mainCommits: async () => chain.filter((c) => c.date >= FROM),
    commit: async (sha: string) => chain.find((c) => c.sha === sha) ?? null,
    runsForSha: async (sha: string) => runs.filter((r) => r.head_sha === sha),
    rerunJournal: async () => journal,
    tree: async () => ['playwright.config.ts', 'package.json', '.github/workflows/ci.yml'],
    file: async (path: string) =>
      path === 'playwright.config.ts' ? 'export default { retries: 0 };' : '{}',
  };
  // m0 reached main by a PR merged before the window (main always has one)
  pulls.push({
    number: 100,
    head_ref: 'b0',
    head_sha: 'p0',
    created_at: t(-90),
    closed_at: t(-60),
    merged_at: t(-60),
    merge_commit_sha: 'm0',
  });
  return { runs, jobs, logs, pulls, files, journal, chain, pushes, add, source };
}

const report = (w: ReturnType<typeof world>, slots = 20) =>
  buildReport(w.source, { from: FROM, to: TO, slots, slotsSource: 'test' });
const inv = (r: { invariants: Array<{ id: string }> }, id: string) =>
  r.invariants.find((i) => i.id === id) as { verdict: string; value: string; details: string[] };
const FAIL = (id: string) => `  1 failed\n    ${id.replace(' > ', ':1:1 › ')} \n`;

describe('runner-hours (I1)', () => {
  it('counts every workflow, drops re-run copies and jobs that never got a runner', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    const a1 = ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' });
    const copies = a1
      .filter((j) => j.conclusion === 'success')
      .map((j) => ({ ...j, id: nextJob++, run_attempt: 2 }));
    w.add({}, [...a1, ...copies, job('unit-and-conformance (run)', 60, 30, 'success', 2)]);
    w.add({ workflow: 'Netlify', head_sha: 'p1' }, [
      job('deploy', 10, 6, 'success'),
      job('queued', 10, 50, 'cancelled', 1, false),
    ]);
    const r = await report(w);
    // CI 1+5+30+40+1 + rerun 30 = 107 min; Netlify 6 min; the queued job counts 0
    expect(r.hours.total * 60).toBeCloseTo(113, 5);
    expect(inv(r, 'I1').value).toMatch(
      /^1\.88 h\/PR \(1\.9 h \/ 1 merged PRs\); CI workflow only 1\.78/,
    );
  });

  it('a later re-run of a window run (attempt started after `to`) leaves the report unchanged', async () => {
    const w = world();
    w.add({}, [...ciJobs(10), ...ciJobs(24 * 60 + 5, {}, 2)]);
    const r = await report(w);
    expect(r.hours.total * 60).toBeCloseTo(77, 5);
    // GitHub's copies of untouched jobs carry attempt 1's dates: they do not pull attempt 2 in
    const c = world();
    const a1 = ciJobs(10, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    const copies = a1
      .filter((j) => j.conclusion === 'success')
      .map((j) => ({ ...j, id: nextJob++, run_attempt: 2 }));
    c.add(
      {
        status: 'in_progress',
        conclusion: null,
        run_attempt: 2,
        run_started_at: t(24 * 60 + 5),
      },
      [...a1, ...copies, job('browser-unit-chromium (suite)', 24 * 60 + 5, 40, null, 2)],
    );
    const rc = await report(c);
    expect(rc.incomplete).toEqual([]);
    expect(rc.hours.total * 60).toBeCloseTo(77, 5);
  });
});

describe('non-PR reds (I2)', () => {
  const ID = 'tests/browser-unit/a.spec.ts > flips';

  it('an id red on a tree without this diff makes the red non-PR; one red only on trees with it stays PR-caused', async () => {
    const w = world();
    const red1 = ciJobs(10, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'p1', head_branch: 'b1' }, red1);
    w.logs.set(red1[3].id, FAIL(ID));
    const red2 = ciJobs(20, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'p2', head_branch: 'b2' }, red2);
    w.logs.set(red2[3].id, FAIL(ID));
    // p3 carries p1's diff (branch on top of #1): its red is not evidence for p1
    const red3 = ciJobs(30, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'p3', head_branch: 'b3', created_at: t(30) }, red3);
    w.logs.set(red3[3].id, FAIL('tests/browser-unit/b.spec.ts > own'));
    w.add({ head_sha: 'p1', head_branch: 'b4' }, ciJobs(40));
    const r = await report(w);
    const i2 = inv(r, 'I2') as ReturnType<typeof inv> & { caveats: string[] };
    // clause 1's re-execution step is not shipped: p3's red is non-PR fail-closed, not PR-caused
    expect(i2.value).toMatch(/^75\.0% \(3 \/ 4 heavy runs\)/);
    expect(i2.verdict).toBe('red');
    expect(i2.details.filter((d) => /no re-execution step/.test(d))).toHaveLength(1);
    expect(i2.caveats[0]).toMatch(/alone: 50\.0% \(2 \/ 4\)/);
  });

  it("a push to main is judged against main before that push: a red on a branch carrying the push's commit is no evidence", async () => {
    const w = world();
    const redPush = ciJobs(301, {
      'browser-unit-chromium (suite)': 'failure',
      'CI gate': 'failure',
    });
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main', created_at: t(301) }, redPush);
    w.logs.set(redPush[3].id, FAIL(ID));
    const redOnTop = ciJobs(400, {
      'browser-unit-chromium (suite)': 'failure',
      'CI gate': 'failure',
    });
    w.add({ head_sha: 'p4', head_branch: 'b4', created_at: t(400) }, redOnTop);
    w.logs.set(redOnTop[3].id, FAIL(ID));
    const i2 = inv(await report(w), 'I2') as ReturnType<typeof inv> & { caveats: string[] };
    // m2's tree lacks p4's diff: p4's red is non-PR. p4 carries m2: m2's red stays PR-caused.
    expect(i2.caveats[0]).toMatch(/alone: 50\.0% \(1 \/ 2\)/);
  });

  it('two pushes to main in one second: the later one is judged against the earlier, not by the clock', async () => {
    const w = world();
    w.pushes[1].at = t(300); // m1 and m2 pushed within the same second
    const red1 = ciJobs(301, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'm1', event: 'push', head_branch: 'main', created_at: t(301) }, red1);
    w.logs.set(red1[3].id, FAIL(ID));
    const red2 = ciJobs(302, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main', created_at: t(302) }, red2);
    w.logs.set(red2[3].id, FAIL(ID));
    const i2 = inv(await report(w), 'I2') as ReturnType<typeof inv> & { caveats: string[] };
    // m1's tree lacks m2's own diff: m2's red is non-PR; m2 carries m1, so m1's stays PR-caused
    expect(i2.caveats[0]).toMatch(/alone: 50\.0% \(1 \/ 2\)/);
  });

  it('one PR flake whose id reds nowhere else still counts: I2 cannot read green without clause 1', async () => {
    const w = world();
    for (let i = 0; i < 39; i++) w.add({ head_sha: 'p2', head_branch: `g${i}` }, ciJobs(10 + i));
    const red = ciJobs(60, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'p1', head_branch: 'b1' }, red);
    w.logs.set(red[3].id, FAIL(ID));
    const i2 = inv(await report(w), 'I2');
    expect(i2.value).toMatch(/^2\.5% \(1 \/ 40/);
    expect(i2.details[0]).toMatch(/fail-closed: no re-execution step/);
  });

  it('fail-closed: a red with no log, or with no failing id, is non-PR and listed apart', async () => {
    const w = world();
    const a = ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' });
    w.add({}, a);
    w.logs.set(
      a[2].id,
      'Test Files  930 passed (938)\n##[error]Process completed with exit code 1.',
    );
    const b = ciJobs(20, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ head_sha: 'p2', head_branch: 'b2' }, b);
    const r = await report(w);
    expect(inv(r, 'I2').value).toMatch(/^100\.0% \(2 \/ 2/);
    expect(inv(r, 'I2').details.join('\n')).toMatch(/no failing test id[\s\S]*log gone/);
  });

  it('a test job that timed out (cancelled while the gate ran) is red; a run-level cancel is not', async () => {
    const w = world();
    const timedOut = ciJobs(10, {
      'browser-unit-chromium (suite)': 'cancelled',
      'CI gate': 'failure',
    });
    w.add({ conclusion: 'cancelled' }, timedOut);
    const superseded = ciJobs(20, {
      'browser-unit-chromium (suite)': 'cancelled',
      'CI gate': 'cancelled',
    });
    w.add({ head_sha: 'p2', conclusion: 'cancelled' }, superseded);
    // a scheduled run is reported apart, never gating (goal: nightly/probe/dispatch)
    w.add(
      { head_sha: 'p5', event: 'schedule' },
      ciJobs(40, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' }),
    );
    // superseded before any test job concluded: not in the denominator
    w.add(
      { head_sha: 'p3', conclusion: 'cancelled' },
      ciJobs(30, {
        'unit-and-conformance (run)': 'cancelled',
        'browser-unit-chromium (suite)': 'cancelled',
        'CI gate': 'cancelled',
      }),
    );
    const r = await report(w);
    // only the timed-out run concluded a test job red (fail-closed: no log); the superseded run
    // still concluded its node job, so it is a heavy run in the denominator
    expect(inv(r, 'I2').value).toMatch(/^50\.0% \(1 \/ 2/);
  });

  it('a re-run that turns green never adds a green: the run counts once, red', async () => {
    const w = world();
    const a1 = ciJobs(10, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    w.add({ run_attempt: 2 }, [...a1, ...ciJobs(60, {}, 2)]);
    const r = await report(w);
    expect(inv(r, 'I2').value).toMatch(/^100\.0% \(1 \/ 1/);
    expect(inv(r, 'I5').details.join('\n')).toMatch(/re-roll: run \d+ attempt 2/);
  });

  it('a ci:rerun (attempt 2 re-runs only the job its live journal marker names) is counted apart, never a signal; any other is a re-roll', async () => {
    // the first test job: a full re-run's first job is the marked one
    const red = 'unit-and-conformance (run)';
    const a1 = ciJobs(10, { [red]: 'failure', 'CI gate': 'failure' });
    // GitHub's attempt n of a one-job re-run: the job and the gate anew, the rest copied
    const oneJob = (prev: Job[], n: number, start: number, c = 'success') => [
      ...prev
        .filter((j) => j.name !== red && j.name !== 'CI gate')
        .map((j) => ({ ...j, id: j.id + 100000 * n, run_attempt: n })),
      job(red, start, 40, c, n),
      job('CI gate', start + 41, 1, c, n),
    ];
    const a2 = oneJob(a1, 2, 60);
    const id = (name: string) => (a1.find((j) => j.name === name) as Job).id;
    type M = { pr: number; run: number; job: number; void: boolean };
    const once = async (jobs: Job[], marks: (run: number) => M[]) => {
      const w = world();
      const run = w.add({ run_attempt: Math.max(...jobs.map((j) => j.run_attempt)) }, jobs);
      w.journal.push(...marks(run.id));
      const i = inv(await report(w), 'I5') as { details: string[]; caveats: string[] };
      return { rolls: i.details.filter((d) => d.startsWith('re-roll')), line: i.caveats[0] };
    };
    const m = (run: number, job = id(red), v = false): M => ({ pr: 1, run, job, void: v });
    const journaled = await once([...a1, ...a2], (run) => [m(run)]);
    expect(journaled.rolls).toEqual([]);
    expect(journaled.line).toMatch(/^ci:rerun re-runs .*: 1 — run \d+ attempt 2$/);
    // re-run again after a voided request: the later entry is live
    expect(
      (await once([...a1, ...a2], (run) => [m(run), m(run, id(red), true), m(run)])).rolls,
    ).toEqual([]);
    const reRoll = async (jobs: Job[], marks: (run: number) => M[], n = 2) => {
      const r = await once(jobs, marks);
      expect(r.rolls).toEqual([
        expect.stringMatching(new RegExp(`^re-roll: run \\d+ attempt ${n} `)),
      ]);
      return r.line;
    };
    // a bare re-run; a marker naming another run's job, another job of this run, or voided
    for (const marks of [
      () => [],
      (run: number) => [m(run + 1)],
      (run: number) => [m(run, id('browser-unit-chromium (suite)'))],
      (run: number) => [m(run), m(run, id(red), true)],
    ])
      expect(await reRoll([...a1, ...a2], marks)).toMatch(/: 0$/);
    // every job re-run (`gh run rerun`) under a live marker
    expect(await reRoll([...a1, ...ciJobs(60, {}, 2)], (run) => [m(run)])).toMatch(/: 0$/);
    // attempt 3 after a journaled attempt 2 that went red again
    const red2 = oneJob(a1, 2, 60, 'failure');
    expect(await reRoll([...a1, ...red2, ...oneJob(red2, 3, 110)], (run) => [m(run)], 3)).toMatch(
      /: 1 — run \d+ attempt 2$/,
    );
  });
});

describe('non-PR reds: one PR across its queue candidates (ADR-0588)', () => {
  const ID = 'tests/browser-unit/a.spec.ts > flips';
  let id = 0;
  const red = (run: Record<string, unknown>) => ({
    run: { id: ++id, head_sha: `s${id}`, ...run },
    job: { id: 9000 + id },
    ids: [ID],
    flaky: [],
  });
  // a rebase rewrites the PR's commits: by ancestry every other run "lacks this diff"
  const rebased = { lacksDiff: async () => true };
  // PR 5 closed: the list still names its branch
  const pulls = [{ number: 5, head_ref: 't3/five', closed_at: t(1), merged_at: t(1) }];

  it("a PR's red on its candidate, its rebased re-candidate or its own PR run is never evidence", async () => {
    const reds = [
      red({ event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-5-m1' }),
      red({ event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-5-m2' }),
      red({ event: 'pull_request', head_branch: 't3/five' }),
    ];
    for (const v of (await classifyReds(reds, rebased, pulls)).values())
      expect(v.kind, v.red.run.head_branch).toBe('no-reexec');
  });

  it("another PR's red on a tree without the diff still is", async () => {
    const reds = [
      red({ event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-5-m1' }),
      red({ event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-6-m1' }),
      red({ event: 'pull_request', head_branch: 't3/seven' }),
    ];
    for (const v of (await classifyReds(reds, rebased, pulls)).values())
      expect(v.kind, v.red.run.head_branch).toBe('other-tree');
  });
});

describe('quantile', () => {
  it('nearest rank: an even count takes the lower middle', () => {
    expect(quantile([30, 20], 0.5)).toBe(20);
    expect(quantile([20, 30], 0.9)).toBe(30);
    // rank ⌈0.9 · 6⌉ = 6: the largest, not the 5th (round would take it)
    expect(quantile([1, 2, 3, 4, 5, 6], 0.9)).toBe(6);
  });
});

describe('re-roll by push (I5)', () => {
  it("a PR's next run after a red, whose diff changes none of the PR's files, is a signal; one that does is not", async () => {
    const w = world();
    w.pulls.push({
      number: 2,
      head_ref: 'b2',
      head_sha: 'p2',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    w.files.set(2, [{ filename: 'p2.ts', patch: '' }]);
    w.add(
      { head_sha: 'p2', head_branch: 'b2' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.add(
      { head_sha: 'p2', head_branch: 'b2' },
      ciJobs(60, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.files.set(3, [{ filename: 'p3.ts', patch: '' }]);
    w.pulls.push({
      number: 3,
      head_ref: 'b3',
      head_sha: 'p3',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    w.add(
      { head_sha: 'p1', head_branch: 'b3' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.add({ head_sha: 'p3', head_branch: 'b3' }, ciJobs(60));
    // a run raced alongside the red (created before the red job finished) is not "after" it
    w.pulls.push({
      number: 4,
      head_ref: 'b5',
      head_sha: 'p2',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    w.add(
      { head_sha: 'p2', head_branch: 'b5' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.add({ head_sha: 'p2', head_branch: 'b5' }, ciJobs(12));
    // a node-only red (no browser job ran) followed by an unchanged run is a signal too
    w.pulls.push({
      number: 6,
      head_ref: 'b6',
      head_sha: 'p4',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    w.files.set(6, [{ filename: 'p6.ts', patch: '' }]);
    const nodeOnly = (start: number, unit: string, gate: string) => [
      job('Change scope', start, 1, 'success'),
      job('unit-and-conformance (run)', start + 1, 30, unit),
      job('browser-unit-chromium (suite)', start + 1, 0, 'skipped', 1, false),
      job('CI gate', start + 31, 1, gate),
    ];
    w.add({ head_sha: 'p4', head_branch: 'b6' }, nodeOnly(10, 'failure', 'failure'));
    w.add({ head_sha: 'p4', head_branch: 'b6' }, nodeOnly(60, 'success', 'success'));
    const details = inv(await report(w), 'I5').details.filter((d) => d.startsWith('next run'));
    expect(details).toHaveLength(2);
    expect(details[0]).toMatch(/^next run, no own change: #2 /);
    expect(details[1]).toMatch(/^next run, no own change: #6 /);
  });
});

describe('re-roll by rebase (I5)', () => {
  it('a next run on a rebased or amended head (the red no ancestor) is unreadable, never cleared by the replayed own files', async () => {
    const w = world();
    w.pulls.push({
      number: 7,
      head_ref: 'b7',
      head_sha: 'p4',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    // p2 → p4 diverge (merge base m0): the diff brings p1.ts, the PR's own file, replayed
    w.files.set(7, [{ filename: 'p1.ts', patch: '' }]);
    w.add(
      { head_sha: 'p2', head_branch: 'b7' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.add({ head_sha: 'p4', head_branch: 'b7' }, ciJobs(60));
    // reset to an older head (p4 → p1, its ancestor): compare is `behind`, no files, still rewritten
    w.pulls.push({
      number: 8,
      head_ref: 'b8',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: null,
      merged_at: null,
      merge_commit_sha: null,
    });
    w.files.set(8, [{ filename: 'p4.ts', patch: '' }]);
    w.add(
      { head_sha: 'p4', head_branch: 'b8' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.add({ head_sha: 'p1', head_branch: 'b8' }, ciJobs(60));
    const i5 = inv(await report(w), 'I5');
    expect(i5.missing.filter((m) => /^#[78]/.test(m))).toEqual([
      expect.stringMatching(/^#7: run \d+ → \d+ \(history rewritten since the red\)$/),
      expect.stringMatching(/^#8: run \d+ → \d+ \(history rewritten since the red\)$/),
    ]);
    expect(i5.details.filter((d) => d.startsWith('next run'))).toEqual([]);
  });
});

describe('merge queue (ADR-0588)', () => {
  const Q = (pr: number) => ({
    event: 'merge_group',
    head_branch: `gh-readonly-queue/main/pr-${pr}-m0`,
  });

  it('I3 measures the queue candidate: a green merge_group run with browser lanes is a full run', async () => {
    const w = world();
    w.add({ ...Q(1), head_sha: 'm1' }, ciJobs(10));
    expect(inv(await report(w), 'I3').value).toBe('p50 42 min, p90 42 min (n = 1)');
  });

  it("I4 reads a queue merge by its merge_group gate on the landed commit, not the PR head's", async () => {
    const w = world();
    w.pushes[1].type = 'merge_queue_merge';
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    // the PR head's admission gate is green; the candidate's gate red → named
    w.add({ head_sha: 'p1' }, ciJobs(0));
    w.add({ ...Q(1), head_sha: 'm1' }, ciJobs(50, { 'CI gate': 'failure' }));
    const red = inv(await report(w), 'I4');
    expect(red.details.join('\n')).toMatch(
      /#1 merged by the queue .* without a green merge_group CI gate/,
    );
    // the candidate's gate green before the merge → not named
    const w2 = world();
    w2.pushes[1].type = 'merge_queue_merge';
    w2.pulls.push({ ...(w.pulls.at(-1) as object) });
    w2.add({ ...Q(1), head_sha: 'm1' }, ciJobs(50));
    expect(inv(await report(w2), 'I4').details.join('\n')).not.toMatch(/#1/);
  });

  it("a merged PR's own red on its PR run and its rebased candidate stays PR-caused", async () => {
    const w = world();
    const X = 'packages/a/tests/x.test.ts > broken';
    // #7 (b7, merged since): PR run on m0 (p2), rebased onto m1 and queued (p3): by ancestry
    // each lacks the other's diff — only the PR list ties the candidate to b7
    w.pulls.push({
      number: 7,
      head_ref: 'b7',
      head_sha: 'p3',
      created_at: t(1),
      closed_at: t(900),
      merged_at: t(900),
      merge_commit_sha: null,
    });
    const red = { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' };
    const own = w.add(
      { head_sha: 'p2', head_branch: 'b7', conclusion: 'failure' },
      ciJobs(10, red),
    );
    const cand = w.add({ ...Q(7), head_sha: 'p3', conclusion: 'failure' }, ciJobs(150, red));
    for (const r of [own, cand])
      w.logs.set((w.jobs.get(r.id) as Job[])[2].id, ` FAIL |node| ${X}\n`);
    expect((await report(w)).queue.pr).toEqual([cand.id]);
  });

  it('counts candidates by outcome and names the PRs re-enqueued after an ejection', async () => {
    const w = world();
    const X = 'packages/a/tests/x.test.ts > broken';
    // #1: ejected by a red only its candidate's tree carries (PR-caused), then passed
    const pr = w.add(
      { ...Q(1), head_sha: 'p3', conclusion: 'failure' },
      ciJobs(10, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    );
    w.logs.set((w.jobs.get(pr.id) as Job[])[2].id, ` FAIL |node| ${X}\n`);
    const passed = w.add({ ...Q(1), head_sha: 'p3' }, ciJobs(100));
    // #2: a red whose log is gone (unclassified: non-PR); #3: no gate concluded (timeout, dequeue),
    // its static stage cut mid-run: no static red
    const nonPr = w.add(
      { ...Q(2), head_sha: 'p2', conclusion: 'failure' },
      ciJobs(200, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' }),
    );
    const none = w.add({ ...Q(3), head_sha: 'p4', conclusion: 'cancelled' }, [
      job('Change scope', 300, 1, 'success'),
      job('static-queue', 302, 2, 'cancelled'),
      job('browser-unit-chromium (suite)', 301, 3, 'cancelled'),
      job('CI gate', 304, 0, 'cancelled', 1, false),
    ]);
    // #4: a red static stage (no test job) is the candidate's own
    const lint = w.add(
      { ...Q(4), head_sha: 'p2', conclusion: 'failure' },
      ciJobs(400, { 'lint-and-typecheck': 'failure', 'CI gate': 'failure' }),
    );
    // #5: since D a candidate's static stage is `static-queue`, beside lanes that went green
    const queued = w.add({ ...Q(5), head_sha: 'p5', conclusion: 'failure' }, [
      ...ciJobs(500, { 'lint-and-typecheck': 'skipped', 'CI gate': 'failure' }),
      job('static-queue', 501, 5, 'failure'),
    ]);
    // #6: static-queue red, then the candidate dequeued while its lanes ran: no verdict, static red
    const cut = w.add({ ...Q(6), head_sha: 'p6', conclusion: 'cancelled' }, [
      job('Change scope', 600, 1, 'success'),
      job('static-queue', 601, 2, 'failure'),
      job('browser-unit-chromium (suite)', 602, 3, 'cancelled'),
      job('CI gate', 605, 0, 'cancelled', 1, false),
    ]);
    const r = await report(w);
    expect(r.queue).toEqual({
      passed: [passed.id],
      pr: [pr.id, lint.id, queued.id],
      nonPr: [nonPr.id],
      none: [none.id, cut.id],
      staticRed: [lint.id, queued.id, cut.id],
      reEnqueued: ['#1'],
    });
    expect(render(r, { fingerprint: 'f' })).toContain(
      `Merge queue: 7 candidates (merge_group runs); passed 1; ejected — PR-caused 3 (runs ${pr.id} ${lint.id} ${queued.id}), non-PR 1 (runs ${nonPr.id}), no verdict (timeout, dequeue, cancel) 2 (runs ${none.id} ${cut.id}); static stage red 3 (runs ${lint.id} ${queued.id} ${cut.id}) (revisit lanes beside it at 2 a week: ADR-0323 2026-12-07); re-enqueued after an ejection: #1`,
    );
  });
});

describe('gate wall (I3) and main (I4)', () => {
  // the candidate's run: a merge queue run (ADR-0588)
  const MG = { event: 'merge_group', head_branch: 'gh-readonly-queue/main/pr-9-m0' };

  it('I3: created → CI gate completed over green heavy candidates; a run whose later attempt went red is not one', async () => {
    const w = world();
    w.add({ ...MG }, ciJobs(10));
    w.add({ ...MG, head_sha: 'p2' }, ciJobs(20));
    w.add({ ...MG, head_sha: 'p2', run_attempt: 2 }, [
      ...ciJobs(30),
      ...ciJobs(100, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' }, 2),
    ]);
    // green attempt 1, then attempt 2 cancelled before its gate existed: not a green run either
    w.add({ ...MG, head_sha: 'p2', run_attempt: 2 }, [
      ...ciJobs(40),
      job('browser-unit-chromium (suite)', 120, 5, 'cancelled', 2),
    ]);
    // a main push run measures no candidate: out of I3
    w.add({ head_sha: 'm9', event: 'push', head_branch: 'main' }, ciJobs(10));
    // a docs-only run: test jobs skipped without a runner, gate green — not heavy, out of I3
    w.add({ ...MG, head_sha: 'p4' }, [
      job('Change scope', 0, 1, 'success'),
      job('browser-unit-chromium (suite)', 1, 0, 'skipped', 1, false),
      job('CI gate', 1, 1, 'success'),
    ]);
    // a heavy run cancelled with its gate (superseded): not green, out of I3
    w.add({ ...MG, head_sha: 'p3', conclusion: 'cancelled' }, [
      job('Change scope', 0, 1, 'success'),
      job('browser-unit-chromium (suite)', 1, 3, 'cancelled'),
      job('CI gate', 4, 1, 'cancelled'),
    ]);
    const r = await report(w);
    expect(inv(r, 'I3').value).toBe('p50 42 min, p90 42 min (n = 2)');
    expect(inv(r, 'I3').verdict).toBe('red');
  });

  it("I3 counts only the candidate's run: a green heavy PR run (a full run before the queue) is named apart, never a wall", async () => {
    // 2026-12-08, 14 days: 66 candidates p50 20 min; 244 heavy PR runs from before the queue made it 43
    const w = world();
    w.add({ ...MG }, ciJobs(10));
    w.add({ head_sha: 'p2' }, [
      job('Change scope', 0, 1, 'success'),
      job('browser-unit-chromium (suite)', 1, 5, 'success'),
      job('CI gate', 6, 94, 'success'),
    ]);
    const i3 = inv(await report(w), 'I3') as { value: string; verdict: string; caveats: string[] };
    expect(i3.value).toBe('p50 42 min, p90 42 min (n = 1)');
    expect(i3.verdict).toBe('red');
    expect(i3.caveats.join('\n')).toMatch(
      /Not candidates, not counted: green heavy `pull_request` runs 1 \(p50 100 min, p90 100 min\)/,
    );
  });

  it('I3 nearest-rank p50/p90 over mixed walls: the middle wall decides, not a lower one', async () => {
    const w = world();
    for (const [i, end] of [60, 10, 40, 20, 50].entries())
      w.add({ ...MG, head_sha: `q${i}` }, [
        job('Change scope', 0, 1, 'success'),
        job('browser-unit-chromium (suite)', 1, 5, 'success'),
        job('CI gate', 6, end - 6, 'success'),
      ]);
    const r = await report(w);
    expect(inv(r, 'I3').value).toBe('p50 40 min, p90 60 min (n = 5)');
    expect(inv(r, 'I3').verdict).toBe('red');
  });

  it('verdicts at their thresholds: I3 25 min green, 26 red; I2 with no heavy run not computed; I1 over budget red', async () => {
    const at = (gateEnd: number) => {
      const w = world();
      w.add({ ...MG }, [
        job('Change scope', 0, 1, 'success'),
        job('browser-unit-chromium (suite)', 1, 20, 'success'),
        job('CI gate', 21, gateEnd - 21, 'success'),
      ]);
      return w;
    };
    const r25 = await report(at(25));
    expect(inv(r25, 'I3').verdict).toBe('green');
    expect(inv(await report(at(26)), 'I3').verdict).toBe('red');
    const none = world();
    none.add({ head_sha: 'p2' }, [
      job('Change scope', 0, 1, 'success'),
      job('CI gate', 1, 1, 'success'),
    ]);
    expect(inv(await report(none), 'I2').verdict).toBe('not computed');
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({}, ciJobs(10));
    expect(inv(await report(w, 1), 'I1').verdict).toBe('red');
  });

  it('I4: a PR merged before its gate went green, and a direct push without a run, are both named', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(30),
      merged_at: t(30),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1', created_at: t(10) }, ciJobs(10)); // gate completes t(52) > merged t(30)
    const r = await report(w);
    const i4 = inv(r, 'I4') as ReturnType<typeof inv> & { missing: string[] };
    expect(i4.value).toBe('2 of 2 main commits without one');
    expect(i4.details.join('\n')).toMatch(/#1 merged/);
    expect(i4.details.join('\n')).toMatch(/^m2 pushed to main 2026-12-01T05:00:00Z/m);
    expect(i4.missing).toEqual([]);
  });

  it('I4: a direct push whose own gate goes green only after it reached main is named', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main' }, ciJobs(300));
    const i4 = inv(await report(w), 'I4');
    expect(i4.value).toBe('1 of 2 main commits without one');
    expect(i4.details[0]).toMatch(/^m2 pushed to main 2026-12-01T05:00:00Z/);
  });

  it('I4: a direct push keeps its local commit date; it is checked by when it reached main', async () => {
    const w = world();
    w.chain[2].date = t(-120); // committed before the window, pushed in it
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main' }, ciJobs(300));
    const i4 = inv(await report(w), 'I4');
    expect(i4.value).toBe('1 of 2 main commits without one');
    expect(i4.details[0]).toMatch(/^m2 pushed to main 2026-12-01T05:00:00Z/);
  });

  it('I4: a gate created before the merge but completed after it was pending, not green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(51),
      merged_at: t(51),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(-40)); // an older gate, green at t(-29)
    w.add({ head_sha: 'p1' }, ciJobs(10)); // gate created t(51), completed t(52)
    // the newer gate, pending at the merge, is what GitHub showed: not the older green
    expect(inv(await report(w), 'I4').details.join('\n')).toMatch(/#1 merged/);
  });

  it('I4 reads the latest gate before the merge: a later red on the same head replaces a green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(120),
      merged_at: t(120),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10)); // green at t(52)
    w.add(
      { head_sha: 'p1' },
      ciJobs(60, { 'unit-and-conformance (run)': 'failure', 'CI gate': 'failure' }),
    ); // red at t(102)
    const i4 = inv(await report(w), 'I4');
    expect(i4.details.join('\n')).toMatch(/#1 merged/);
  });

  it('I4 reads the gate GitHub showed at the merge: a heavy run whose gate did not exist yet does not replace the light green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(60),
      merged_at: t(60),
      merge_commit_sha: 'm1',
    });
    // draft-light run: gate green at t(12)
    w.add({ head_sha: 'p1' }, [
      job('Change scope', 10, 1, 'success'),
      job('CI gate', 11, 1, 'success'),
    ]);
    // ready: heavy run created t(50); its gate (needs every lane) only appears at t(91), red
    w.add(
      { head_sha: 'p1', created_at: t(50) },
      ciJobs(50, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' }),
    );
    const i4 = inv(await report(w), 'I4') as ReturnType<typeof inv> & { caveats: string[] };
    expect(i4.details.join('\n')).not.toMatch(/#1/); // m2 (direct push, no run) is the one
    expect(i4.caveats.join('\n')).toMatch(/draft-light run's gate counts/);
  });

  it('I4: a re-run of an old run that turned its gate red before the merge is what GitHub showed', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(200),
      merged_at: t(200),
      merge_commit_sha: 'm1',
    });
    // R0 light at t(0), R1 heavy green at t(92); R0 re-run (attempt 2) gate red at t(151)
    w.add({ head_sha: 'p1', run_attempt: 2, created_at: t(0) }, [
      job('Change scope', 0, 1, 'success'),
      job('CI gate', 1, 1, 'success'),
      job('Change scope', 140, 1, 'success', 2),
      job('CI gate', 150, 1, 'failure', 2),
    ]);
    w.add({ head_sha: 'p1', created_at: t(50) }, ciJobs(50));
    const i4 = inv(await report(w), 'I4');
    expect(i4.details.join('\n')).toMatch(/#1 merged/);
  });

  it('I4: commits brought by one push all reach main at its time; one green on its SHA by then is green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', head_branch: 'b9' }, ciJobs(200)); // m2 green t(242)
    w.chain.push({ sha: 'm3', date: t(350), parents: ['m2'] });
    w.add({ head_sha: 'm3', head_branch: 'b8' }, ciJobs(310)); // m3 green t(352)
    w.pushes.splice(2, 1, { after: 'm3', at: t(400) }); // m2 and m3 in one push
    w.add({ head_sha: 'm3', event: 'push', head_branch: 'main' }, ciJobs(400));
    const i4 = inv(await report(w), 'I4') as ReturnType<typeof inv> & { missing: string[] };
    expect([i4.verdict, i4.value, i4.missing]).toEqual([
      'green',
      '0 of 3 main commits without one',
      [],
    ]);
  });

  it('I4: every commit a rebase merge brings is judged by its PR head gate', async () => {
    const w = world();
    // m0 ← r1 ← m1: #1 rebase-merged, two commits in one pr_merge update
    w.chain.splice(1, 0, { sha: 'r1', date: t(90), parents: ['m0'] });
    w.chain[2].parents = ['r1'];
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    const i4 = inv(await report(w), 'I4');
    expect([i4.value, i4.details.join('\n')]).toEqual([
      '1 of 3 main commits without one',
      'm2 pushed to main 2026-12-01T05:00:00Z without a green CI gate of its own',
    ]);
  });

  it('I4: a PR merge no merged PR into main names is missing, never judged as a direct push', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      base_ref: 'feature', // not into main: its merge commit names no main PR
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'm1', head_branch: 'b9' }, ciJobs(10)); // a green gate on m1 itself
    const i4 = inv(await report(w), 'I4') as ReturnType<typeof inv> & { missing: string[] };
    expect(i4.missing).toEqual([
      'm1: reached main by pr_merge m1, no PR merged into main names it',
    ]);
  });

  it('I4: the push, not its push run, is when a commit reached main: a gate green in between is late', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', head_branch: 'b9' }, ciJobs(259)); // gate green t(301), pushed t(300)
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main', created_at: t(302) }, null);
    const i4 = inv(await report(w), 'I4');
    expect(i4.details).toEqual([
      'm2 pushed to main 2026-12-01T05:00:00Z without a green CI gate of its own',
    ]);
  });

  it('I4: a direct push before the window, under a PR merge in it, stays out of the window', async () => {
    const w = world();
    // m0 ← mP (pushed directly at t(-60)) ← m1 (merge of #1) ← m2
    w.chain.splice(1, 0, { sha: 'mP', date: t(-70), parents: ['m0'] });
    w.chain[2].parents = ['mP', 'p1'];
    w.pushes.splice(1, 0, { after: 'mP', at: t(-30) });
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    const i4 = inv(await report(w), 'I4') as ReturnType<typeof inv> & { missing: string[] };
    expect(i4.value).toBe('1 of 2 main commits without one'); // m1 green, m2 not
    expect([...i4.details, ...i4.missing].join('\n')).not.toMatch(/mP|#1/);
  });

  it('I4: a commit dated after the window but pushed in it is judged, not dropped', async () => {
    const w = world();
    w.chain[2].date = t(24 * 60 + 500); // committer clock ahead; `[skip ci]` push, no run
    const i4 = inv(await report(w), 'I4');
    expect(i4.details.slice(1)).toEqual([
      'm2 pushed to main 2026-12-01T05:00:00Z without a green CI gate of its own',
    ]);
  });

  it('main activity log that does not chain, leaves the first-parent chain or stops short: incomplete', async () => {
    type Log = (s: string) => Promise<Array<{ before: string }>>;
    const wrap = (
      w: ReturnType<typeof world>,
      f: (log: Array<{ before: string }>) => unknown[],
    ) => {
      const src = w.source as unknown as { mainLog: Log };
      const real = src.mainLog;
      src.mainLog = async (since) => f(await real(since)) as Array<{ before: string }>;
    };
    const gap = world();
    wrap(gap, (log) => [{ ...log[0], before: 'mX' }, ...log.slice(1)]); // an update not served
    await expect(report(gap)).rejects.toThrow(/m2\) does not follow m1/);
    const forced = world();
    forced.chain.push({ sha: 'mF', date: t(390), parents: ['m0'] }); // m1, m2 rewritten away
    forced.chain[0].parents = ['m-1']; // stops at m0, the older tip, never walks on
    forced.pushes.push({ after: 'mF', at: t(400) });
    await expect(report(forced)).rejects.toThrow(/mF's first parents never reach m2/);
    const deleted = world();
    wrap(deleted, (log) => [
      log[0],
      { ...log[1], before: '0000000000', type: 'branch_creation' },
      { ...log[1], before: 'm1', after: '0000000000', type: 'branch_deletion' },
      ...log.slice(1),
    ]);
    await expect(report(deleted)).rejects.toThrow(/main deleted and re-created at/);
    const empty = world();
    wrap(empty, () => []);
    await expect(report(empty)).rejects.toThrow(/main activity log empty/);
    const foxtrot = world();
    foxtrot.chain[2].parents = ['m0', 'm1']; // main moved onto a merge whose first parent is not main
    await expect(report(foxtrot)).rejects.toThrow(/m2's first parents never reach m1/);
    const short = world();
    wrap(short, (log) => log.slice(0, 2)); // pages end at m1, inside the window
    await expect(report(short)).rejects.toThrow(/does not follow anything served/);
  });

  it("main's tip at the window start is the update before it; a branch created inside the window has none", async () => {
    const w = world();
    const i5 = (await report(w)).invariants.find((i: { id: string }) => i.id === 'I5') as {
      missing: string[];
    };
    expect(i5.missing.join('\n')).not.toMatch(/unknown/);
    const young = world();
    const src = young.source as unknown as {
      mainLog: (s: string) => Promise<Array<{ at: string }>>;
    };
    const real = src.mainLog;
    // the branch itself created at t(10): no update before the window, and that is not a gap
    src.mainLog = async (since) =>
      (await real(since)).map((u, i, all) => (i === all.length - 1 ? { ...u, at: t(10) } : u));
    const r = await report(young);
    const y5 = r.invariants.find((i: { id: string }) => i.id === 'I5') as { missing: string[] };
    expect(y5.missing.join('\n')).toMatch(/main tip at 2026-12-01T00:00:00Z unknown/);
  });

  it('I4 window: an update exactly at `from` is in, one exactly at `to` is out', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(-90),
      closed_at: FROM,
      merged_at: FROM,
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1', created_at: t(-60) }, ciJobs(-60));
    w.add({ head_sha: 'p2', head_branch: 'b2' }, ciJobs(10)); // the window's gating workflow
    w.pushes[2].at = TO;
    expect(inv(await report(w), 'I4').value).toBe('0 of 1 main commits without one');
  });

  it('I1 names where S comes from and the observed peak; a peak above S is information at that S, never the verdict', async () => {
    // 2026-12-08: S = 20 from the goal, while the window itself held 41 jobs at once
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({}, ciJobs(10)); // lint, node and browser hold runners at once: peak 3
    const r = await buildReport(w.source, {
      from: FROM,
      to: TO,
      slots: 1,
      slotsSource: 'the goal',
    });
    const i1 = r.invariants.find((i: { id: string }) => i.id === 'I1') as {
      verdict: string;
      caveats: string[];
    };
    expect(i1.verdict).toBe('red');
    const text = i1.caveats.join('\n');
    expect(text).toMatch(
      /^S = 1: the goal\. The cap of the account running these jobs is unmeasured/m,
    );
    expect(text).toMatch(
      /Observed peak of jobs holding a runner at once: 3 \(a lower bound on the cap\), above S = 1\./,
    );
    expect(text).toMatch(
      /Information, not a verdict: at S = 3 \(observed peak, a lower bound on the cap\) the bound would be 0\.53 h\/PR — this window's 1\.28 would not pass\./,
    );
    // at S ≥ the peak there is nothing to inform
    const at3 = await buildReport(w.source, { from: FROM, to: TO, slots: 3, slotsSource: 'x' });
    const c3 = (at3.invariants[0] as { caveats: string[] }).caveats.join('\n');
    expect(c3).not.toMatch(/Information, not a verdict/);
    expect(c3).not.toMatch(/above S/);
  });

  it('I1 within budget at an assumed S is not computed, never green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({}, ciJobs(10));
    expect(inv(await report(w, 1000), 'I1').verdict).toBe('not computed');
  });

  it('I4: an old-dated direct push after the window does not cut the window off main', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(30),
      merged_at: t(30),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1', created_at: t(10) }, ciJobs(10)); // gate green only after the merge
    // main head m3: committed before the window, pushed after it
    w.chain.push({ sha: 'm3', date: t(-200), parents: ['m2'] });
    w.pushes.push({ after: 'm3', at: t(24 * 60 + 60) });
    const i4 = inv(await report(w), 'I4');
    expect(i4.details.join('\n')).toMatch(/#1 merged/);
  });

  it('I4 green: gate green on the final head before merge; a direct push of a SHA green before it was pushed', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', head_branch: 'b9' }, ciJobs(200)); // its PR run, before the push
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main' }, ciJobs(300));
    expect(inv(await report(w), 'I4').verdict).toBe('green');
  });

  it('I1 counts PRs whose own merge reached main: a stacked PR merged through another is not one', async () => {
    const w = world();
    const pr = (number: number, sha: string, base = 'main') => ({
      number,
      base_ref: base,
      head_ref: `b${number}`,
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: sha,
    });
    w.pulls.push(pr(1, 'm1'), pr(2, 'p1'), pr(3, 'x9', 'feature'));
    w.add({}, ciJobs(10));
    const i1 = inv(await report(w), 'I1') as ReturnType<typeof inv> & { caveats: string[] };
    expect(i1.value).toMatch(/\/ 1 merged PRs/);
    expect(i1.caveats.join('\n')).toMatch(/not counted: #2 #3/);
  });
});

describe('incomplete data is loud', () => {
  it('a run whose jobs were deleted: every verdict INCOMPLETE, exit 2', async () => {
    const w = world();
    w.add({}, ciJobs(10));
    w.add({ head_sha: 'p2' }, null);
    const r = await report(w);
    expect(r.incomplete.join('\n')).toMatch(/jobs gone/);
    expect(exitCode(r)).toBe(2);
    const text = render(r, { fingerprint: 'f' });
    expect(text).toMatch(/INCOMPLETE DATA/);
    expect(text).not.toMatch(/GREEN/);
  });

  it('a job of the gating workflow with no lane rule is named, not dropped', async () => {
    const w = world();
    w.add({}, [...ciJobs(10), job('node-isolate', 10, 20, 'failure')]);
    const r = await report(w);
    expect(r.incomplete.join('\n')).toMatch(/'node-isolate'.*no lane rule/);
  });

  it('an in-progress run is incomplete; one re-run after `to` is not (its attempt is outside)', async () => {
    const w = world();
    w.add({ status: 'in_progress', conclusion: null }, ciJobs(10));
    expect(exitCode(await report(w))).toBe(2);
    const later = world();
    later.add(
      { status: 'in_progress', conclusion: null, run_attempt: 2, run_started_at: t(24 * 60 + 5) },
      ciJobs(10),
    );
    expect((await report(later)).incomplete).toEqual([]);
  });

  it('a run that never gets jobs (invalid workflow, fork run awaiting approval) is final, not missing', async () => {
    const w = world();
    w.add({ conclusion: 'startup_failure' }, []);
    w.add({ status: 'action_required', conclusion: 'action_required' }, []);
    w.add({ conclusion: 'failure' }, []);
    expect((await report(w)).incomplete).toEqual([
      expect.stringMatching(/run 3 .*completed with no jobs listed/),
    ]);
  });

  it('[fault: corrupt-input] a run left queued with no job, its record and its job list each served a day after its last change, is read as not started: 0 h, named', async () => {
    // GitHub, 2026-12-07 19:16–19:26Z: 3 runs created, never given a job, still `queued` 27 h on
    const ghost = (served: string | null) => ({
      status: 'queued',
      conclusion: null,
      created_at: t(60),
      updated_at: t(60),
      read_at: served,
    });
    const none = (served: string | null) => Object.assign([] as Job[], { served });
    const DAY = t(60 + 24 * 60);
    const w = world();
    w.add({}, ciJobs(10));
    w.add(ghost(DAY), none(DAY));
    const r = await report(w);
    expect(r.incomplete).toEqual([]);
    expect(exitCode(r)).not.toBe(2);
    expect(r.hours.total * 60).toBeCloseTo(77, 5);
    expect(render(r, { fingerprint: 'f' })).toMatch(
      /Read as final.*\n.*run 2 \(CI, 2026-12-01T01:00:00Z\): queued, no job, unchanged since 2026-12-01T01:00:00Z; run served 2026-12-02T01:00:00Z, its jobs 2026-12-02T01:00:00Z — read as not started, 0 h/,
    );
    // either reply under a day after the last change, or with no served time (a snapshot kept
    // before it was recorded): a snapshot of two moments, or one that could still start — incomplete
    const SOON = t(60 + 24 * 60 - 1);
    for (const [run, jobs] of [
      [SOON, DAY],
      [DAY, SOON], // a refreshed run beside a job list kept from an earlier read
      [null, DAY],
      [DAY, null],
    ]) {
      const v = world();
      v.add(ghost(run), none(jobs));
      expect((await report(v)).incomplete.join('\n')).toMatch(/run 1 \(CI\) is queued/);
    }
    // queued with a job listed: waiting for a runner, incomplete
    const q = world();
    const listed = Object.assign(
      [{ ...job('Change scope', 60, 0, null, 1, false), status: 'queued' }],
      { served: t(60 + 48 * 60) },
    );
    q.add(ghost(t(60 + 48 * 60)), listed);
    expect(exitCode(await report(q))).toBe(2);
  });

  it('[fault: corrupt-input] a job still `in_progress` whose record carries its conclusion and end is over: counted, named', async () => {
    // GitHub, runs 2026-12-07 03:03Z and 21:16Z: `Change scope` in_progress a day after completed_at
    const w = world();
    const js = ciJobs(10);
    js[0].status = 'in_progress';
    w.add({}, js);
    const r = await report(w);
    expect(r.incomplete).toEqual([]);
    expect(r.hours.total * 60).toBeCloseTo(77, 5);
    expect(render(r, { fingerprint: 'f' })).toMatch(
      /job \d+ \(Change scope\) of run 1: in_progress, yet concluded success at 2026-12-01T00:11:00Z — over/,
    );
    // a record short of its runner, start or end: still unfinished, never 0 h
    for (const lack of [{ completed_at: null }, { runner_name: null }, { started_at: null }]) {
      const open = world();
      const os = ciJobs(10);
      os[0] = { ...os[0], status: 'in_progress', ...lack };
      open.add({}, os);
      expect((await report(open)).incomplete.join('\n')).toMatch(
        /\(Change scope\) of run 1 is in_progress/,
      );
    }
  });

  it('a finished job that held a runner but has no end time is incomplete, never 0 h', async () => {
    const w = world();
    const js = ciJobs(10, { 'browser-unit-chromium (suite)': 'failure', 'CI gate': 'failure' });
    js[3].completed_at = null;
    w.add({}, js);
    expect((await report(w)).incomplete.join('\n')).toMatch(/ran on a runner, no start\/end time/);
  });

  it("a merged PR's files the API no longer serves: I5 names them and is never green", async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.files.set(1, null);
    w.add({}, ciJobs(10));
    const r = await report(w);
    const i5 = inv(r, 'I5') as ReturnType<typeof inv> & { missing: string[] };
    expect(i5.verdict).toBe('not computed');
    expect(i5.missing).toContain('#1: files unavailable');
    expect(render(r, { fingerprint: 'f' })).toMatch(/! missing: #1: files unavailable/);
    expect(exitCode(r)).toBe(1);
  });

  it('I4 with jobs gone for the only run that could have been green: not computed, never green', async () => {
    const w = world();
    w.pulls.push({
      number: 1,
      head_ref: 'b1',
      head_sha: 'p1',
      created_at: t(0),
      closed_at: t(100),
      merged_at: t(100),
      merge_commit_sha: 'm1',
    });
    w.add({ head_sha: 'p1' }, ciJobs(10));
    w.add({ head_sha: 'm2', head_branch: 'b9' }, ciJobs(200));
    w.add({ head_sha: 'm2', event: 'push', head_branch: 'main' }, ciJobs(300));
    const r0 = await report(w);
    expect(inv(r0, 'I4').verdict).toBe('green');
    // the PR run's jobs expire after the window was read once: the I4 lookup sees null
    const src = w.source;
    const jobs = src.jobs;
    let calls = 0;
    src.jobs = async (run: { id: number }) => (run.id === 1 && ++calls > 1 ? null : jobs(run));
    const r = await report(w);
    expect(inv(r, 'I4').verdict).toBe('not computed');
  });

  it('I5 never reads green while the outcome-list rule is unbuilt, and says what is missing', async () => {
    const w = world();
    w.add({}, ciJobs(10));
    const r = await report(w);
    expect(inv(r, 'I5').verdict).toBe('not computed');
    expect(inv(r, 'I5').value).toMatch(/not computed: the widened-accepted-outcome-list rule/);
    expect(exitCode(r)).toBe(1);
    expect(render(r, { fingerprint: 'f' })).toMatch(/^I5 NOT COMPUTED/m);
  });

  it('caveats say what is unbuilt, not what has shipped: flake-sentry files issues, the candidate is the queue run', async () => {
    // 2026-12-08 output: «flake-sentry (map unit 12) not shipped», «the candidate-only rule (map
    // unit 11) is not in ci.yml yet» — both had shipped
    const w = world();
    w.add({}, ciJobs(10));
    const text = render(await report(w), { fingerprint: 'f' });
    expect(text).not.toMatch(/not shipped|not in ci\.yml yet/);
    expect(text).toMatch(
      /Not built: the exception for a next run that brings the `main` commits closing its red's flake-sentry issues/,
    );
  });
});
