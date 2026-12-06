// flake-sentry: every red test job of a gating run, classified by the throughput report's own
// rules (invariants.mjs `classifyReds`), and every red job of a scheduled `nightly` run (main's
// tree: no ancestry), as occurrences of a signature — one public issue each (sentry-issues.mjs).
// Records only: nothing here re-runs, skips or quarantines a test.
import { IncompleteDataError } from './github.mjs';
import { ancestry, loadMain } from './history.mjs';
import { classifyReds, loadReds } from './invariants.mjs';
import { RED, assertionLines, parseOutage, parseTestLog } from './lanes.mjs';
import { loadModel } from './model.mjs';

/**
 * @typedef {import('./source.mjs').Source} Source
 * @typedef {import('./model.mjs').RunX} RunX
 * @typedef {import('./model.mjs').JobX} JobX
 * @typedef {import('./invariants.mjs').Red} Red
 * @typedef {{
 *   sig: string, title: string, job: number, jobName: string, run: number, attempt: number,
 *   at: string, created: string, event: string, branch: string, assertion: string | null,
 * }} Occurrence one red of a signature; `at` = the job's end, `created` = its run's creation (a push
 *   to main created after a close carries the fix)
 * @typedef {{ run: number, job: string, event: string, branch: string, what: string, outcome: string }} Row
 *   the run summary's line for each red: filed under a signature, or why not
 * @typedef {{ from: string, to: string, tip: string, occurrences: Occurrence[], rows: Row[] }} Collected
 */

export const WINDOW_DAYS = 7;
const iso = (/** @type {number} */ t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');

/** Why a red has no test signature: its issue title. */
const UNCLASSIFIED = /** @type {const} */ ({
  'log-gone': 'log gone',
  'no-id': 'no failing test id in the log',
  ancestry: 'ancestry undecidable (a commit gone from the API)',
});

/** Shard and matrix suffix dropped: one signature per suite, whatever shard ran it. */
const unsharded = (/** @type {string} */ name) => name.replace(/\s*\(.*$/, '');
const laneOf = (/** @type {JobX} */ j) => unsharded(j.lane);
const NIGHTLY = 'nightly';

/**
 * Classify the reds of the window ending at `to` and return the occurrences in scope: run `runId`'s
 * reds, or with `all` every gating run's (reconcile: a run the sentry missed is filed by the next).
 * Evidence is always the whole window; a fork's run is neither filed nor evidence (its log is the
 * fork's text).
 * @param {Source} source
 * @param {{ repo: string, to: string, runId: number, all: boolean }} o
 * @returns {Promise<Collected>}
 */
export async function collect(source, { repo, to, runId, all }) {
  const from = iso(Date.parse(to) - WINDOW_DAYS * 864e5);
  const model = await loadModel(source, from, to);
  const target = model.runs.find((r) => r.id === runId);
  if (!target) {
    const gone = model.incomplete.find((m) => m.startsWith(`run ${runId} `));
    throw new IncompleteDataError(
      gone ?? `run ${runId}: not a run of the listed workflows created in ${from} .. ${to}`,
    );
  }
  const main = await loadMain(source, from);
  const tip = main.chain.at(-1)?.sha;
  if (!tip) throw new IncompleteDataError('main has no commit in the window');

  const own = (/** @type {RunX} */ r) => r.head_repo === repo;
  const inScope = (/** @type {RunX} */ r) => r.gating && (all || r.id === runId);
  // a fork's logs are never read: its jobs are named by the fork (no quota it can spend)
  const all_ = await loadReds({ ...model, runs: model.runs.filter(own) }, source);
  // classifyReds decides a job by its first id seen elsewhere; split per id so each id is judged
  // alone (a PR-caused id beside a flaky one stays PR-caused). Same rule, one id per pseudo-job.
  /** @type {Array<{ red: Red, id: string | null, job: JobX }>} */
  const parts = all_.flatMap((red) =>
    (red.ids?.length ? red.ids : [null]).map((id) => ({
      red: { ...red, ids: id === null ? red.ids : [id], job: { ...red.job } },
      id,
      job: red.job,
    })),
  );
  // every PR, closed too: a queue candidate's PR names the branch its other runs ran on
  const verdicts = await classifyReds(
    parts.map((p) => p.red),
    ancestry(source, main),
    await source.pulls(),
  );

  /** @type {Occurrence[]} */
  const occurrences = [];
  /** @type {Row[]} */
  const rows = [];
  /** @type {Map<number, Map<string, string>>} */
  const lines = new Map();
  const assertion = async (/** @type {JobX} */ job, /** @type {string} */ id) => {
    let m = lines.get(job.id);
    if (!m) {
      const text = await source.log(job.id); // cached by loadReds' read
      m = text === null ? new Map() : assertionLines(text);
      lines.set(job.id, m);
    }
    return m.get(id) ?? null;
  };
  const base = (/** @type {RunX} */ run, /** @type {JobX} */ job) => ({
    run: run.id,
    job: job.name,
    event: run.event,
    branch: run.head_branch,
  });

  for (const { red, id, job } of parts) {
    const { run } = red;
    if (!inScope(run)) continue;
    const v = /** @type {import('./invariants.mjs').Verdict} */ (verdicts.get(red.job));
    const occ = {
      job: job.id,
      jobName: job.name,
      run: run.id,
      attempt: job.run_attempt,
      at: /** @type {string} */ (job.completed_at),
      event: run.event,
      branch: run.head_branch,
      created: run.created_at,
    };
    if (v.kind === 'no-reexec') {
      rows.push({
        ...base(run, job),
        what: /** @type {string} */ (id),
        outcome: 'not filed: red only on trees carrying this diff (PR-caused, or a first sighting)',
      });
      continue;
    }
    if (v.kind === 'other-tree' && id !== null) {
      const sig = `test:${id}`;
      occurrences.push({ ...occ, sig, title: `flake: ${id}`, assertion: await assertion(job, id) });
      rows.push({ ...base(run, job), what: id, outcome: `filed: ${v.why}` });
      continue;
    }
    const kind = /** @type {keyof typeof UNCLASSIFIED} */ (v.kind);
    const lane = laneOf(job);
    const sig = `unclassified:${kind}:${lane}`;
    occurrences.push({
      ...occ,
      sig,
      title: `unclassified red: ${UNCLASSIFIED[kind]} (${lane})`,
      assertion: id === null ? null : await assertion(job, id),
    });
    rows.push({ ...base(run, job), what: id ?? '—', outcome: `filed unclassified: ${v.why}` });
  }

  // nightly: main's tree, so no ancestry; every red id is filed, a red job without one by name
  // (lane-start error, registry outage, lost runner, a job with no test ids). No gate to tell a
  // timeout from a run-level cancel: a job cancelled on its runner counts.
  const nightly = (/** @type {RunX} */ r) =>
    r.workflow === NIGHTLY && r.event === 'schedule' && (all || r.id === runId);
  for (const run of model.runs.filter(nightly))
    for (const job of run.jobs) {
      const red =
        RED.has(String(job.conclusion)) ||
        (job.conclusion === 'cancelled' && job.runner_name !== null);
      if (!red || job.duplicate) continue;
      const text = await source.log(job.id);
      const name = unsharded(job.name);
      // a failing test the reporter names as running during a registry outage is the outage's
      // (one job-level issue); every other failing id is filed as itself
      const outage = text === null ? null : parseOutage(text);
      const failed = text === null ? [] : parseTestLog(text).failed;
      // Playwright's summary appends a test's tags to its title; the reporter's titlePath has none
      const inOutage = (/** @type {string} */ id) => {
        const bare = id.replace(/(?:\s+@[\w-]+)+$/, '');
        return outage?.during.some((t) => bare === t || bare.endsWith(`/${t}`)) ?? false;
      };
      const ids = failed.filter((id) => !inOutage(id));
      const occ = {
        job: job.id,
        jobName: job.name,
        run: run.id,
        attempt: job.run_attempt,
        at: job.completed_at ?? run.run_started_at,
        event: run.event,
        branch: run.head_branch,
        created: run.created_at,
      };
      for (const id of ids) {
        const title = `nightly red: ${id}`;
        occurrences.push({
          ...occ,
          sig: `nightly:${id}`,
          title,
          assertion: await assertion(job, id),
        });
        rows.push({ ...base(run, job), what: id, outcome: 'filed: nightly red' });
      }
      if (outage && (ids.length < failed.length || !failed.length)) {
        const sig = `nightly:job:${name}:registry-outage`;
        const title = `nightly red: job ${name}: registry outage`;
        occurrences.push({ ...occ, sig, title, assertion: outage.first });
        const what = failed.filter(inOutage).join(', ') || '—';
        rows.push({ ...base(run, job), what, outcome: 'filed: nightly red, registry outage' });
        continue;
      }
      if (ids.length) continue;
      const title = `nightly red: job ${name} (no failing test id)`;
      occurrences.push({ ...occ, sig: `nightly:job:${name}`, title, assertion: null });
      rows.push({
        ...base(run, job),
        what: '—',
        outcome: `filed: nightly red, ${text === null ? 'log gone' : 'no failing test id'}`,
      });
    }

  for (const run of model.runs.filter((r) => !own(r) && inScope(r)))
    for (const job of run.redTestJobs)
      rows.push({
        ...base(run, job),
        what: '—',
        outcome: "not filed: a fork's run (its log is the fork's text, never evidence)",
      });
  // a red job of a gating run that no lane rule names is no test job the rules know: listed loud
  // red = the model's rule for a test job: failure/timed_out, or cancelled while the gate ran
  for (const run of model.runs.filter(inScope))
    for (const { jobs, gate } of run.attempts)
      for (const job of jobs)
        if (
          job.lane.startsWith('unknown:') &&
          !job.duplicate &&
          (RED.has(String(job.conclusion)) ||
            (job.conclusion === 'cancelled' && (gate === 'success' || gate === 'failure')))
        )
          rows.push({
            ...base(run, job),
            what: '—',
            outcome: 'unclassified, not filed: no lane rule (tools/ci/src/lanes.mjs GATING_LANES)',
          });
  // a run whose jobs are gone or unreadable hides its reds: listed loud (in-progress runs file
  // themselves when they end)
  const runOf = (/** @type {string} */ m) => Number(/\brun (\d+)\b/.exec(m)?.[1]);
  for (const m of new Set(model.incomplete))
    if (
      /jobs gone|completed with no jobs|no start\/end time/.test(m) &&
      (all || runOf(m) === runId)
    )
      rows.push({ run: runOf(m), job: '—', event: '—', branch: '—', what: '—', outcome: `! ${m}` });
  return { from, to, tip, occurrences, rows };
}

/**
 * The PRs that changed a test's file on main in the 72 h before it was first seen red: whom the
 * revert rule asks about. A file no single path of main's tree ends with is not resolved, never
 * guessed.
 * @param {Source} source
 * @param {string} tip main's tip
 * @returns {(id: string, firstSeen: string) => Promise<import('./sentry-issues.mjs').Introduced>}
 */
export function introducer(source, tip) {
  /** @type {Promise<string[] | null> | null} */
  let tree = null;
  return async (id, firstSeen) => {
    const file = id.startsWith('parity:') ? id.slice(7) : id.split(' > ')[0];
    tree ??= source.tree(tip);
    const paths = await tree;
    if (paths === null) return { why: `main's tree at ${tip.slice(0, 9)} not served` };
    const hits = paths.filter((p) => p === file || p.endsWith(`/${file}`));
    if (hits.length !== 1) return { why: `${hits.length} paths of main end with ${file}` };
    const path = /** @type {string} */ (hits[0]);
    const since = iso(Date.parse(firstSeen) - 72 * 3600e3);
    const shas = await source.fileCommits(path, tip, since, firstSeen);
    if (shas === null) return { why: `history of ${path} not served` };
    /** @type {Set<number>} */
    const prs = new Set();
    for (const sha of shas) {
      const ns = await source.commitPulls(sha);
      if (ns === null) return { why: `PRs of ${sha.slice(0, 9)} not served` };
      for (const n of ns) prs.add(n);
    }
    return { path, prs: [...prs].sort((a, b) => a - b) };
  };
}
