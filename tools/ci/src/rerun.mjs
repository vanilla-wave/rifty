#!/usr/bin/env node
// pnpm ci:rerun --pr <N> --job <job id> [--workflow ci.yml]
// The one re-run allowed for a red the PR did not cause (user 2026-12-06, goal Decisions: one job,
// open incident first seen outside this PR, ≤ 48 h, journaled; once per run and the run's only red:
// map M7): a red test job of the newest CI pull_request run at a PR's head whose open flake-sentry issue
// records that very job. Journal first:
// the comment on the incident is written before the re-run is requested, so no re-run goes
// unrecorded; a re-run request that fails is noted with the attempt read back. Closes nothing: the
// issue stays open, the red stays in I2, both attempts' hours in I1; the I5 audit counts it apart.
// Env: GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY (owner/name), GITHUB_TOKEN or GH_TOKEN.
// Exit: 0 journaled and re-run requested, 1 refused (stdout names the condition), 3 tool failure.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GATE_JOB, createLogReader, gatingLane, isTestLane, linesOf } from './lanes.mjs';
import { LABEL, cleaner, githubIssues, stateOf } from './sentry-issues.mjs';

export const MAX_AGE_H = 48;

/** A condition the re-run needs does not hold: nothing was written. */
export class Refused extends Error {}

/** @param {string} why @returns {never} */
const refuse = (why) => {
  throw new Refused(why);
};

// a red job in the gate's sense: a cancelled job of a completed run is a timeout (traps
// ci-cancelled-vs-timeout), never a pass
const RED = new Set(['failure', 'timed_out', 'cancelled']);

/**
 * @typedef {{ state: string, head_sha: string, head_ref: string, fork: boolean }} Pull
 * @typedef {{ id: number, name: string, run_id: number, conclusion: string | null }} Job
 * @typedef {{ id: number, event: string, head_sha: string, head_branch: string, path: string, status: string, run_attempt: number }} Run
 * @typedef {{
 *   pull(n: number): Promise<Pull>,
 *   job(id: number): Promise<Job>,
 *   run(id: number): Promise<Run>,
 *   headRuns(sha: string, workflow: string): Promise<number[]>,
 *   jobs(runId: number, attempt: number): Promise<Job[]>,
 *   log(jobId: number): Promise<import('./lanes.mjs').LogDigest | null>,
 *   rerun(jobId: number): Promise<void>,
 * }} Actions
 * @typedef {import('./sentry-issues.mjs').IssueStore} IssueStore
 * @typedef {{ number: number, id: string, first: string, firstOn: string }} Incident
 * @typedef {{ pr: number, sha: string, branch: string, run: number, job: Job, incidents: Incident[] }} Eligible
 */

/**
 * Every condition, read live; the first that fails refuses.
 * @param {{ pr: number, jobId: number, workflow: string, now: string }} o
 * @param {Actions} gh
 * @param {IssueStore} issues
 * @returns {Promise<Eligible>}
 */
export async function check({ pr: n, jobId, workflow, now }, gh, issues) {
  const pr = await gh.pull(n);
  if (pr.state !== 'open') refuse(`PR #${n} is ${pr.state}`);
  if (pr.fork) refuse(`PR #${n} is from a fork: flake-sentry never files a fork's run`);
  const job = await gh.job(jobId);
  const run = await gh.run(job.run_id);
  // the candidate's red ejected the PR from the queue (ADR-0588): a green re-run merges nothing
  if (run.event === 'merge_group')
    refuse(
      `job ${jobId}: run ${run.id} is a merge-queue candidate: its red already ejected #${n}, a re-run merges nothing (re-enqueue: map Open questions)`,
    );
  if (run.event !== 'pull_request' || !run.path.endsWith(`/${workflow}`))
    refuse(`job ${jobId}: run ${run.id} is not a ${workflow} pull_request run`);
  // two PRs can share a head commit: the branch is the PR's identity
  if (run.head_sha !== pr.head_sha || run.head_branch !== pr.head_ref)
    refuse(
      `job ${jobId}: run ${run.id} tested ${run.head_branch} @ ${run.head_sha.slice(0, 9)}, not #${n}'s head`,
    );
  if (run.status !== 'completed') refuse(`run ${run.id} is ${run.status}`);
  const newest = Math.max(...(await gh.headRuns(pr.head_sha, workflow)));
  // a re-run joins `ci-pr-<N>` and cancels the newer run (traps ci-cancelled-vs-timeout (2))
  if (run.id !== newest) refuse(`run ${run.id} is not the head's newest run (${newest})`);
  // attempt 1 only: one re-run per run, whether or not its journal entry was written
  if (run.run_attempt !== 1)
    refuse(`run ${run.id} is at attempt ${run.run_attempt}: it was re-run already`);
  const reds = (await gh.jobs(run.id, 1)).filter(
    (j) => j.name !== GATE_JOB && RED.has(String(j.conclusion)),
  );
  if (!reds.some((j) => j.id === job.id)) refuse(`job ${jobId} is not red (${job.conclusion})`);
  if (!isTestLane(gatingLane(job.name))) refuse(`'${job.name}' is not a test job`);
  if (reds.length !== 1)
    refuse(
      `run ${run.id} has ${reds.length} red jobs (${reds.map((j) => `'${j.name}'`).join(', ')}): one job's re-run cannot turn its gate green`,
    );
  const log = await gh.log(job.id);
  const ids = log?.failed ?? [];
  if (!ids.length)
    refuse(
      `job ${jobId}: ${log === null ? 'log gone' : 'no failing test id in the log'} — an unclassified red's signature spans the whole lane, no incident proves this one; the manager's route`,
    );

  const recorded = (await issues.list()).flatMap((issue) => {
    const state = stateOf(issue.body);
    return state ? [{ issue, state }] : [];
  });
  /** @type {Incident[]} */
  const incidents = [];
  for (const id of ids) {
    const sig = `test:${id}`;
    const at = `'${id}'`;
    const found = recorded.filter((x) => x.state.sig === sig);
    if (!found.length) refuse(`${at}: no ${LABEL} issue (red only on trees carrying this diff?)`);
    if (found.length > 1)
      refuse(
        `${at}: ${found.length} issues (${found.map((x) => `#${x.issue.number}`).join(', ')}): the next flake-sentry run folds them`,
      );
    const [{ issue, state }] = /** @type {[(typeof found)[0]]} */ (found);
    const ref = `${at} #${issue.number}`;
    if (issue.state !== 'open') refuse(`${ref} is ${issue.state}`);
    if (!state.seen.some(([j]) => j === job.id))
      refuse(
        `${ref} does not record job ${job.id}: flake-sentry did not file this red under it (it files minutes after a run ends)`,
      );
    // first seen, never the issue's open or reopen time: a reopen does not reset the age
    const ageH = (Date.parse(now) - Date.parse(state.first)) / 3600e3;
    if (!(ageH <= MAX_AGE_H))
      refuse(`${ref}: first seen ${state.first}, ${ageH.toFixed(1)} h ago (> ${MAX_AGE_H} h)`);
    const firsts = state.latest.filter((o) => o.at === state.first);
    if (!firsts.length)
      refuse(`${ref}: its first occurrence is no longer shown: not provably outside #${n}`);
    // a branch name is the PR's identity (classifyReds' rule): a recreated branch is this PR
    if (firsts.some((o) => o.branch === pr.head_ref))
      refuse(`${ref}: first seen on this PR's branch '${pr.head_ref}'`);
    incidents.push({
      number: issue.number,
      id,
      first: state.first,
      firstOn: /** @type {{ branch: string }} */ (firsts[0]).branch,
    });
  }
  return { pr: n, sha: pr.head_sha, branch: pr.head_ref, run: run.id, job, incidents };
}

/** @typedef {{ pr: number, run: number, job: number, void: boolean }} Mark */
/** @param {'rerun' | 'rerun-void'} kind @param {{ pr: number, run: number, job: { id: number } }} e */
const mark = (kind, e) =>
  `<!-- ci:${kind}:${JSON.stringify({ pr: e.pr, run: e.run, job: e.job.id })} -->`;
const MARK_RE = /<!-- ci:(rerun|rerun-void):\{"pr":(\d+),"run":(\d+),"job":(\d+)\} -->/g;

/**
 * The markers in one comment body, in order: `rerun` journals a re-run, `rerun-void` follows an
 * entry whose re-run was read back not started (attempt 1). Text that only looks like one (docs quoting it) is none.
 * @param {string} body
 * @returns {Mark[]}
 */
export const marks = (body) =>
  [...body.matchAll(MARK_RE)].map((m) => ({
    pr: Number(m[2]),
    run: Number(m[3]),
    job: Number(m[4]),
    void: m[1] === 'rerun-void',
  }));

/**
 * The journal entry: public bytes (ADR-0583 scan), one per incident the job's red carries.
 * @param {Eligible} e
 * @param {{ now: string, serverUrl: string, repo: string }} o
 */
export function journal(e, { now, serverUrl, repo }) {
  const { scan, code } = cleaner(undefined);
  const link = `${serverUrl}/${repo}/actions/runs/${e.run}/job/${e.job.id}`;
  const text = [
    `**ci:rerun** ${now}: [run ${e.run} · ${code(e.job.name)}](${link}) of #${e.pr} (head \`${e.sha.slice(0, 9)}\`), attempt 1 → 2.`,
    '',
    ...e.incidents.map(
      (i) =>
        `- #${i.number} ${code(i.id)}: open, records this job, first seen ${i.first} on ${code(i.firstOn)}`,
    ),
    '',
    "Closes nothing: the incident stays open and its fix owed, the red stays counted (goal I2), both attempts' hours count (I1). One re-run per run.",
    '',
    mark('rerun', e),
  ].join('\n');
  if (scan(text).size) throw new Error('ci:rerun: refused to post the journal: internal host');
  return text;
}

/**
 * Check, journal on every incident, then request the re-run. A journal write that fails requests
 * nothing; a re-run request that fails after the journal is noted under each entry written, with
 * the run's attempt read back (a request GitHub took before the reply was lost did re-run).
 * @param {{ pr: number, jobId: number, workflow: string, now: string, serverUrl: string, repo: string }} o
 * @param {Actions} gh
 * @param {IssueStore} issues
 * @returns {Promise<Eligible>}
 */
export async function rerun(o, gh, issues) {
  const e = await check(o, gh, issues);
  const text = journal(e, o);
  /** @type {number[]} */
  const written = [];
  /** @param {string} note */
  const annotate = async (note) => {
    for (const w of written) await issues.comment(w, note).catch(() => {});
  };
  for (const { number } of e.incidents) {
    try {
      await issues.comment(number, text);
    } catch (error) {
      await annotate(
        `ci:rerun of job ${e.job.id} not requested: the journal write on #${number} failed.\n\n${mark('rerun-void', e)}`,
      );
      throw new Error(`journal write on #${number} failed, nothing re-run: ${String(error)}`);
    }
    written.push(number);
  }
  try {
    await gh.rerun(e.job.id);
  } catch (error) {
    const n = await gh.run(e.run).then(
      (r) => r.run_attempt,
      () => null,
    );
    const attempt =
      n === null
        ? `run ${e.run}'s attempt unread: whether it re-ran is unknown`
        : `run ${e.run} at attempt ${n} when read back`;
    // attempt 1 read back: nothing started, the entry is void (a later hand re-run is a re-roll)
    await annotate(
      `ci:rerun of job ${e.job.id}: the re-run request failed (${String(error)}); ${attempt}.${n === 1 ? `\n\n${mark('rerun-void', e)}` : ''}`,
    );
    throw new Error(
      `journaled on #${written.join(', #')}, but the re-run request failed: ${String(error)}; ${attempt}`,
    );
  }
  return e;
}

/**
 * GitHub Actions of one repo: the reads `check` needs and the one write. Any non-2xx throws.
 * @param {{ apiUrl: string, token: string, repo: string, fetch?: typeof globalThis.fetch }} o
 * @returns {Actions}
 */
export function githubActions({ apiUrl, token, repo, fetch = globalThis.fetch }) {
  const base = `${apiUrl}/repos/${repo}`;
  /** @param {string} method @param {string} path */
  async function call(method, path) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    return res;
  }
  /** @param {string} path */
  async function get(path) {
    const res = await call('GET', path);
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  }
  /** @param {string} path @param {string} field one page of 100 holds it, else loud */
  async function all(path, field) {
    const json = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100`);
    if (json.total_count > json[field].length)
      throw new Error(`GET ${path}: ${json.total_count} ${field}, over one page`);
    return json[field];
  }
  return {
    async pull(n) {
      const p = await get(`/pulls/${n}`);
      return {
        state: p.state,
        head_sha: p.head.sha,
        head_ref: p.head.ref,
        fork: p.head.repo?.full_name !== repo,
      };
    },
    job: (id) => get(`/actions/jobs/${id}`),
    run: (id) => get(`/actions/runs/${id}`),
    headRuns: async (sha, workflow) =>
      (
        await all(
          `/actions/workflows/${encodeURIComponent(workflow)}/runs?head_sha=${sha}&event=pull_request`,
          'workflow_runs',
        )
      ).map((/** @type {{ id: number }} */ r) => r.id),
    jobs: (runId, attempt) => all(`/actions/runs/${runId}/attempts/${attempt}/jobs`, 'jobs'),
    async log(jobId) {
      const res = await call('GET', `/actions/jobs/${jobId}/logs`);
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) throw new Error(`GET logs of job ${jobId}: HTTP ${res.status}`);
      // as a stream, as source.mjs: a job log can pass the longest string V8 makes
      const reader = createLogReader();
      for await (const line of linesOf(res.body ?? [])) reader.line(line);
      return reader.done();
    },
    async rerun(jobId) {
      const res = await call('POST', `/actions/jobs/${jobId}/rerun`);
      if (!res.ok) throw new Error(`POST rerun of job ${jobId}: HTTP ${res.status}`);
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      pr: { type: 'string' },
      job: { type: 'string' },
      workflow: { type: 'string', default: 'ci.yml' },
    },
  });
  const apiUrl = process.env.GITHUB_API_URL;
  const serverUrl = process.env.GITHUB_SERVER_URL;
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const pr = Number(values.pr);
  const jobId = Number(values.job);
  const positive = (/** @type {number} */ x) => Number.isSafeInteger(x) && x > 0;
  if (!apiUrl || !serverUrl || !repo || !token || !positive(pr) || !positive(jobId)) {
    process.stderr.write(
      'ci:rerun needs --pr <N>, --job <job id>, GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_TOKEN or GH_TOKEN\n',
    );
    process.exit(3);
  }
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const o = { pr, jobId, workflow: String(values.workflow), now, serverUrl, repo };
  try {
    const e = await rerun(
      o,
      githubActions({ apiUrl, token, repo }),
      githubIssues({ apiUrl, token, repo }),
    );
    process.stdout.write(
      `re-run requested: job ${e.job.id} '${e.job.name}' of run ${e.run}; journaled on #${e.incidents.map((i) => i.number).join(', #')}\n`,
    );
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    process.stdout.write(`ci:rerun refused, nothing written: ${error.message}\n`);
    process.exit(1);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(
      `ci:rerun failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(3);
  });
}
