import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { Refused, githubActions, marks, rerun } from './rerun.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { fileOccurrences, githubIssues } from './sentry-issues.mjs';

// An in-memory GitHub REST API (the network boundary, the only thing faked); the issue bodies are
// written by flake-sentry's real filing code, the command's checks and journal are real.
const API = 'https://api.test';
const REPO = 'o/r';
const NOW = '2026-12-06T12:00:00Z';
const SHA = 'a'.repeat(40);
const BRANCH = 't3/mine';
const ID = 'packages/a/tests/x.test.ts > suite > flaky';
const h = (x: number) => new Date(Date.parse(NOW) - x * 3600e3).toISOString().replace('.000Z', 'Z');

type Job = { id: number; name: string; run_id: number; run_attempt: number; conclusion: string };
type Issue = {
  number: number;
  title: string;
  body: string | null;
  state: string;
  closed_at: string | null;
};

function github() {
  const pull = {
    number: 7,
    state: 'open',
    head: { sha: SHA, ref: BRANCH, repo: { full_name: REPO } },
  };
  const runs = new Map<number, Record<string, unknown>>();
  const jobs = new Map<string, Job[]>(); // `${run}/${attempt}`
  const logs = new Map<number, string>();
  const issues: Issue[] = [];
  const comments: Array<{ n: number; body: string }> = [];
  const calls: string[] = [];
  const fail = new Map<string, number>(); // `METHOD /path-prefix` → status
  const lost = new Set<string>(); // `METHOD /path-prefix`: served, then the reply lost (502)
  let nextJob = 9000;

  const addRun = (
    id: number,
    o: { sha?: string; branch?: string; red?: Array<{ name: string; ids: string[] }> } = {},
  ) => {
    runs.set(id, {
      id,
      event: 'pull_request',
      head_sha: o.sha ?? SHA,
      head_branch: o.branch ?? BRANCH,
      path: '.github/workflows/ci.yml',
      status: 'completed',
      run_attempt: 1,
    });
    const red = o.red ?? [{ name: 'unit-and-conformance (run)', ids: [ID] }];
    const list: Job[] = [
      {
        id: nextJob++,
        name: 'lint-and-typecheck',
        run_id: id,
        run_attempt: 1,
        conclusion: 'success',
      },
      {
        id: nextJob++,
        name: 'e2e-chromium (1)',
        run_id: id,
        run_attempt: 1,
        conclusion: 'success',
      },
    ];
    for (const r of red) {
      const j = { id: nextJob++, name: r.name, run_id: id, run_attempt: 1, conclusion: 'failure' };
      list.push(j);
      logs.set(
        j.id,
        `2026-12-06T10:00:00.0Z  RUN  v3\n${r.ids.map((x) => ` FAIL  ${x}\nAssertionError: expected 2 to be 1`).join('\n')}\n`,
      );
    }
    list.push({
      id: nextJob++,
      name: 'CI gate',
      run_id: id,
      run_attempt: 1,
      conclusion: red.length ? 'failure' : 'success',
    });
    jobs.set(`${id}/1`, list);
    return list.filter((j) => j.conclusion === 'failure' && j.name !== 'CI gate');
  };

  // flake-sentry's own filing, into this API's issues
  const sentryStore = {
    list: async () => issues.map((i) => ({ ...i })),
    create: async ({ title, body }: { title: string; body: string }) => {
      issues.push({ number: issues.length + 1, title, body, state: 'open', closed_at: null });
      return issues.length;
    },
    update: async (n: number, p: { body?: string; state?: string }) => {
      const i = issues[n - 1] as Issue;
      if (p.body !== undefined) i.body = p.body;
      if (p.state) i.state = p.state;
    },
    comment: async () => {},
  };
  const file = (o: {
    at: string;
    job: number;
    run: number;
    branch: string;
    id?: string;
    event?: string;
  }) =>
    fileOccurrences(
      [
        {
          sig: `test:${o.id ?? ID}`,
          title: `flake: ${o.id ?? ID}`,
          job: o.job,
          jobName: 'unit-and-conformance (run)',
          run: o.run,
          attempt: 1,
          at: o.at,
          created: o.at,
          event: o.event ?? 'pull_request',
          branch: o.branch,
          assertion: null,
        },
      ],
      sentryStore,
      {
        now: NOW,
        serverUrl: 'https://git.test',
        repo: REPO,
        introducedBy: async () => ({ path: 'x', prs: [] }),
      },
    );
  // every occurrence the window holds, re-filed as flake-sentry's `--all` does
  const filed: Array<Parameters<typeof file>[0]> = [];
  const sentry = async (o: Parameters<typeof file>[0]) => {
    filed.push(o);
    for (const x of filed) await file(x);
  };

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url: string, init: { method?: string; body?: string }) => {
    const method = init.method ?? 'GET';
    const u = new URL(url);
    const path = u.pathname.replace(`/repos/${REPO}`, '');
    calls.push(`${method} ${path}`);
    for (const [k, status] of fail) if (`${method} ${path}`.startsWith(k)) return json(status, {});
    const route = `${method} ${path}`;
    const num = (re: RegExp) => Number(re.exec(route)?.[1] ?? Number.NaN);
    if (/^GET \/pulls\/\d+$/.test(route))
      return num(/(\d+)$/) === pull.number ? json(200, pull) : json(404, {});
    if (/^GET \/actions\/jobs\/\d+\/logs$/.test(route)) {
      const t = logs.get(num(/jobs\/(\d+)/));
      return t === undefined ? json(410, {}) : new Response(t, { status: 200 });
    }
    if (/^(GET \/actions\/jobs\/\d+|POST \/actions\/jobs\/\d+\/rerun)$/.test(route)) {
      const id = num(/jobs\/(\d+)/);
      const job = [...jobs.values()].flat().find((j) => j.id === id);
      if (!job) return json(404, {});
      if (method === 'GET') return json(200, job);
      // GitHub: a new attempt; the re-run job and its dependents get new ids, the rest carry over
      const run = runs.get(job.run_id) as { run_attempt: number; status: string };
      const n = run.run_attempt + 1;
      run.run_attempt = n;
      run.status = 'queued';
      jobs.set(
        `${job.run_id}/${n}`,
        (jobs.get(`${job.run_id}/${n - 1}`) as Job[]).map((j) =>
          j.id === id || j.name === 'CI gate'
            ? { ...j, id: nextJob++, run_attempt: n, conclusion: 'queued' }
            : { ...j, run_attempt: n },
        ),
      );
      if ([...lost].some((k) => route.startsWith(k))) return json(502, {});
      return new Response(null, { status: 201 });
    }
    if (/^GET \/actions\/runs\/\d+$/.test(route)) {
      const r = runs.get(num(/(\d+)$/));
      return r ? json(200, r) : json(404, {});
    }
    const attempt = /^GET \/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs$/.exec(route);
    if (attempt) {
      const list = jobs.get(`${attempt[1]}/${attempt[2]}`) ?? [];
      return json(200, { total_count: list.length, jobs: list });
    }
    if (route === 'GET /actions/workflows/ci.yml/runs') {
      const sha = u.searchParams.get('head_sha');
      const list = [...runs.values()].filter(
        (r) => r.head_sha === sha && r.event === u.searchParams.get('event'),
      );
      return json(200, { total_count: list.length, workflow_runs: list });
    }
    if (route === 'GET /issues') return json(200, issues);
    if (/^POST \/issues\/\d+\/comments$/.test(route)) {
      comments.push({ n: num(/issues\/(\d+)/), body: JSON.parse(String(init.body)).body });
      return json(201, {});
    }
    return json(500, { unrouted: `${method} ${path}` });
  };
  const run = (jobId: number) =>
    rerun(
      { pr: 7, jobId, workflow: 'ci.yml', now: NOW, serverUrl: 'https://git.test', repo: REPO },
      githubActions({ apiUrl: API, token: 't', repo: REPO, fetch }),
      githubIssues({ apiUrl: API, token: 't', repo: REPO, fetch }),
    );
  const writes = () => calls.filter((c) => !c.startsWith('GET'));
  return { pull, runs, jobs, issues, comments, calls, fail, lost, addRun, sentry, run, writes };
}

/** The eligible case: another branch red first (5 h ago), then this PR's run, filed by the sentry. */
async function eligible() {
  const gh = github();
  await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
  const [red] = gh.addRun(900);
  await gh.sentry({ at: h(1), job: (red as Job).id, run: 900, branch: BRANCH });
  return { gh, job: red as Job };
}

const refused = async (p: Promise<unknown>, why: RegExp) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(Refused);
  expect((e as Error).message).toMatch(why);
};

describe('ci:rerun: one journaled re-run of a red the PR did not cause', () => {
  it('eligible: journals on the incident first, then re-runs that one job; the issue stays open and unchanged', async () => {
    const { gh, job } = await eligible();
    const before = gh.issues.map((i) => ({ ...i }));
    const e = await run(gh, job.id);
    expect(e.incidents).toEqual([{ number: 1, id: ID, first: h(5), firstOn: 't3/other' }]);
    expect(gh.writes()).toEqual(['POST /issues/1/comments', `POST /actions/jobs/${job.id}/rerun`]);
    const [entry] = gh.comments;
    expect(entry?.n).toBe(1);
    expect(entry?.body).toContain('**ci:rerun**');
    expect(entry?.body).toContain(`/actions/runs/900/job/${job.id}`);
    expect(entry?.body).toContain('Closes nothing');
    // the writer → reader contract of the I5 audit; text quoting the marker's shape is none
    expect(marks(String(entry?.body))).toEqual([{ pr: 7, run: 900, job: job.id, void: false }]);
    expect(marks('marker `<!-- ci:rerun:{pr,run,job} -->` (README)')).toEqual([]);
    expect(gh.issues).toEqual(before);
  });

  it('no issue: refused, nothing written', async () => {
    const gh = github();
    const [red] = gh.addRun(900);
    await refused(run(gh, (red as Job).id), /no flake-sentry issue/);
    expect(gh.writes()).toEqual([]);
  });

  it('an issue first seen in this PR (later seen elsewhere too): refused', async () => {
    const gh = github();
    const [red] = gh.addRun(900);
    await gh.sentry({ at: h(3), job: (red as Job).id, run: 900, branch: BRANCH });
    await gh.sentry({ at: h(1), job: 2, run: 801, branch: 't3/other' });
    await refused(run(gh, (red as Job).id), /first seen on this PR's branch 't3\/mine'/);
    expect(gh.writes()).toEqual([]);
  });

  it("an issue first seen on an earlier run of this PR's branch (a recreated branch too): refused", async () => {
    const gh = github();
    await gh.sentry({ at: h(6), job: 3, run: 700, branch: BRANCH });
    await gh.sentry({ at: h(4), job: 2, run: 801, branch: 't3/other' });
    const [red] = gh.addRun(900);
    await gh.sentry({ at: h(1), job: (red as Job).id, run: 900, branch: BRANCH });
    await refused(run(gh, (red as Job).id), /first seen on this PR's branch/);
  });

  it('an issue first seen over 48 h ago: refused, even when reopened since', async () => {
    const gh = github();
    await gh.sentry({ at: h(49), job: 2, run: 801, branch: 't3/other' });
    (gh.issues[0] as Issue).state = 'closed';
    // a red on a push to main after the close reopens it: open again, its first seen unchanged
    await gh.sentry({ at: h(2), job: 4, run: 802, branch: 'main', event: 'push' });
    (gh.issues[0] as Issue).state = 'open';
    const [red] = gh.addRun(900);
    await gh.sentry({ at: h(1), job: (red as Job).id, run: 900, branch: BRANCH });
    await refused(
      run(gh, (red as Job).id),
      new RegExp(`first seen ${h(49)}, 49\\.0 h ago \\(> 48 h\\)`),
    );
    expect(gh.writes()).toEqual([]);
  });

  it('a closed issue: refused', async () => {
    const { gh, job } = await eligible();
    (gh.issues[0] as Issue).state = 'closed';
    await refused(run(gh, job.id), /#1 is closed/);
    expect(gh.writes()).toEqual([]);
  });

  it('a second re-run of the same job (its new attempt red again): refused, journal or not', async () => {
    const { gh, job } = await eligible();
    await run(gh, job.id);
    const again = (gh.jobs.get('900/2') as Job[]).find((j) => j.name === job.name) as Job;
    again.conclusion = 'failure';
    Object.assign(gh.runs.get(900) as object, { status: 'completed' });
    await gh.sentry({ at: h(0.5), job: again.id, run: 900, branch: BRANCH });
    await refused(run(gh, again.id), /attempt 2: it was re-run already/);
    // the first attempt's job id again: the run's attempt decides, not the id
    await refused(run(gh, job.id), /attempt 2: it was re-run already/);
    gh.comments.length = 0; // a lost journal entry changes nothing: the run's attempt decides
    await refused(run(gh, again.id), /it was re-run already/);
    expect(gh.writes().filter((c) => c.endsWith('/rerun'))).toHaveLength(1);
  });

  it('a signature that differs (same file, another test): refused', async () => {
    const gh = github();
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    const [red] = gh.addRun(900, {
      red: [{ name: 'unit-and-conformance (run)', ids: [`${ID} too`] }],
    });
    await refused(run(gh, (red as Job).id), new RegExp(`'${ID} too': no flake-sentry issue`));
  });

  it('an issue that does not record this job (filed for another job, or not filed yet): refused', async () => {
    const gh = github();
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    const [red] = gh.addRun(900);
    await refused(run(gh, (red as Job).id), /does not record job/);
  });

  it('every failing id of the job needs its incident: one PR-caused id beside the flaky one refuses', async () => {
    const gh = github();
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    const mine = 'packages/a/tests/y.test.ts > mine';
    const [red] = gh.addRun(900, {
      red: [{ name: 'unit-and-conformance (run)', ids: [ID, mine] }],
    });
    await gh.sentry({ at: h(1), job: (red as Job).id, run: 900, branch: BRANCH });
    await refused(run(gh, (red as Job).id), new RegExp(`'${mine}': no flake-sentry issue`));
  });

  it('another red job in the run: refused (one job, and its re-run could not turn the gate green)', async () => {
    const gh = github();
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    const [a] = gh.addRun(900, {
      red: [
        { name: 'unit-and-conformance (run)', ids: [ID] },
        { name: 'e2e-chromium (2)', ids: ['tests/e2e/z.spec.ts > z'] },
      ],
    });
    await gh.sentry({ at: h(1), job: (a as Job).id, run: 900, branch: BRANCH });
    await refused(run(gh, (a as Job).id), /2 red jobs/);
  });

  it('a red with no failing test id (unclassified): refused, the manager routes it', async () => {
    const gh = github();
    const [red] = gh.addRun(900, { red: [{ name: 'unit-and-conformance (run)', ids: [] }] });
    await refused(run(gh, (red as Job).id), /no failing test id in the log/);
  });

  it("not the head's newest run (re-running it cancels the newer one), or not at the head: refused", async () => {
    const { gh, job } = await eligible();
    gh.addRun(901, { red: [] });
    await refused(run(gh, job.id), /not the head's newest run \(901\)/);
    gh.runs.delete(901);
    gh.pull.head.sha = 'b'.repeat(40);
    await refused(run(gh, job.id), /not #7's head/);
    expect(gh.writes()).toEqual([]);
  });

  it('a job that is not red, or not a test job: refused', async () => {
    const { gh, job } = await eligible();
    const lint = (gh.jobs.get('900/1') as Job[]).find(
      (j) => j.name === 'lint-and-typecheck',
    ) as Job;
    await refused(run(gh, lint.id), /is not red \(success\)/);
    lint.conclusion = 'failure';
    await refused(run(gh, lint.id), /not a test job/);
    expect(job.conclusion).toBe('failure');
  });

  it('a closed PR, or one from a fork: refused', async () => {
    const { gh, job } = await eligible();
    gh.pull.state = 'closed';
    await refused(run(gh, job.id), /PR #7 is closed/);
    gh.pull.state = 'open';
    gh.pull.head.repo.full_name = 'fork/r';
    await refused(run(gh, job.id), /from a fork/);
    expect(gh.writes()).toEqual([]);
  });

  it('a red of the merge-queue candidate (the PR is out of the queue already): refused, nothing written', async () => {
    const { gh, job } = await eligible();
    Object.assign(gh.runs.get(900) as object, {
      event: 'merge_group',
      head_branch: `gh-readonly-queue/main/pr-7-${'c'.repeat(40)}`,
    });
    await refused(run(gh, job.id), /merge-queue candidate: its red already ejected #7/);
    expect(gh.writes()).toEqual([]);
  });

  it("another PR's job at the same head commit: refused, the run's branch is not this PR's", async () => {
    const gh = github();
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    const [red] = gh.addRun(900, { branch: 't3/twin' });
    await gh.sentry({ at: h(1), job: (red as Job).id, run: 900, branch: 't3/twin' });
    await refused(run(gh, (red as Job).id), /run 900 tested t3\/twin @ aaaaaaaaa, not #7's head/);
    expect(gh.writes()).toEqual([]);
  });

  it('two issues for one signature (a sentry race not folded yet): refused', async () => {
    const { gh, job } = await eligible();
    gh.issues.push({ ...(gh.issues[0] as Issue), number: 2 });
    await refused(run(gh, job.id), /2 issues \(#1, #2\)/);
  });

  it('its first occurrence pushed out of the 20 shown: not provably outside the PR, refused', async () => {
    const { gh, job } = await eligible();
    for (let i = 0; i < 20; i++)
      await gh.sentry({ at: h(4 - i / 10), job: 100 + i, run: 810 + i, branch: `t3/b${i}` });
    await refused(run(gh, job.id), /first occurrence is no longer shown/);
  });

  it('the journal write fails: nothing is re-run', async () => {
    const { gh, job } = await eligible();
    gh.fail.set('POST /issues/1/comments', 403);
    await expect(run(gh, job.id)).rejects.toThrow(/journal write on #1 failed, nothing re-run/);
    expect(gh.writes()).toEqual(['POST /issues/1/comments']);
    expect((gh.runs.get(900) as { run_attempt: number }).run_attempt).toBe(1);
  });

  it('a journal write fails on the second incident: the first entry is followed by a note, nothing re-run', async () => {
    const gh = github();
    const other = 'packages/a/tests/y.test.ts > also';
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other' });
    await gh.sentry({ at: h(5), job: 1, run: 800, branch: 't3/other', id: other });
    const [red] = gh.addRun(900, {
      red: [{ name: 'unit-and-conformance (run)', ids: [ID, other] }],
    });
    const job = (red as Job).id;
    await gh.sentry({ at: h(1), job, run: 900, branch: BRANCH });
    await gh.sentry({ at: h(1), job, run: 900, branch: BRANCH, id: other });
    gh.fail.set('POST /issues/2/comments', 403);
    await expect(run(gh, job)).rejects.toThrow(/journal write on #2 failed, nothing re-run/);
    expect(gh.comments.map((c) => c.n)).toEqual([1, 1]);
    expect(gh.comments[1]?.body).toMatch(/not requested: the journal write on #2 failed/);
    expect(marks(String(gh.comments[1]?.body))).toEqual([{ pr: 7, run: 900, job, void: true }]);
    expect(gh.writes().filter((c) => c.endsWith('/rerun'))).toEqual([]);
  });

  it('the re-run request fails after the journal: a note with the attempt read back; the one re-run is not spent', async () => {
    const { gh, job } = await eligible();
    gh.fail.set('POST /actions/jobs/', 502);
    await expect(run(gh, job.id)).rejects.toThrow(/journaled on #1, but the re-run request failed/);
    expect(gh.comments.map((c) => c.n)).toEqual([1, 1]);
    expect(gh.comments[1]?.body).toMatch(
      /re-run request failed .*run 900 at attempt 1 when read back/,
    );
    // voided: a hand re-run after it is a re-roll, never covered by the entry
    expect(marks(String(gh.comments[1]?.body))).toEqual([
      { pr: 7, run: 900, job: job.id, void: true },
    ]);
    gh.fail.clear();
    await run(gh, job.id);
    expect(gh.comments.map((c) => c.n)).toEqual([1, 1, 1]);
    expect((gh.runs.get(900) as { run_attempt: number }).run_attempt).toBe(2);
  });

  it('GitHub took the re-run but its reply was lost: the note says it re-ran (attempt 2), never "nothing"', async () => {
    const { gh, job } = await eligible();
    gh.lost.add('POST /actions/jobs/');
    await expect(run(gh, job.id)).rejects.toThrow(/re-run request failed/);
    expect(gh.comments[1]?.body).toMatch(/run 900 at attempt 2 when read back/);
    expect(marks(String(gh.comments[1]?.body))).toEqual([]); // it re-ran: the entry stays live
    gh.lost.clear();
    Object.assign(gh.runs.get(900) as object, { status: 'completed' });
    await refused(run(gh, job.id), /attempt 2: it was re-run already/);
  });
});

const run = (gh: ReturnType<typeof github>, jobId: number) => gh.run(jobId);

describe('ci:rerun command line', () => {
  it('without its arguments and environment: exit 3, nothing requested', () => {
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./rerun.mjs', import.meta.url))],
      {
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      },
    );
    expect(r.stderr).toContain('ci:rerun needs --pr <N>, --job <job id>');
    expect(r.status).toBe(3);
  });
});
