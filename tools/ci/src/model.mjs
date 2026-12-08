// Window model: runs created in [from, to), their jobs, runner-hours. Goal measurement comment:
// runner-hours = job completed − started, jobs with a runner only, rerun duplicates dropped;
// gating run = `pull_request`/`merge_group`/`push` run of the workflow carrying `CI gate`
// (merge_group: the merge queue's candidate, ADR-0588).
import { GATE_JOB, RED, gatingLane, isTestLane, reportLane } from './lanes.mjs';

/**
 * @typedef {import('./source.mjs').Run} Run
 * @typedef {import('./source.mjs').Job} Job
 * @typedef {Job & { lane: string, test: boolean, browser: boolean, hours: number, duplicate: boolean, failed: boolean, red: boolean }} JobX
 * @typedef {{ n: number, jobs: JobX[], gate: string | null }} Attempt
 * @typedef {Run & {
 *   gating: boolean, attempts: Attempt[], jobs: JobX[], heavy: boolean, nodeOnly: boolean,
 *   redTestJobs: JobX[], concludedTestJob: boolean,
 * }} RunX
 * @typedef {{ from: string, to: string, runs: RunX[], gatingWorkflows: string[], incomplete: string[], final: string[], peakRunning: number }} Model
 *   final: records GitHub left unfinished that their own fields show are final, each with that evidence
 */

const ms = (/** @type {string} */ s) => Date.parse(s);
/** Requests in flight: ~1.6 s per API call; results keep input order, so the report does not depend on it. */
export const FETCH_LIMIT = 6;

/**
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function mapLimit(items, limit, fn) {
  /** @type {R[]} */
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
export const GATING_EVENTS = new Set(['pull_request', 'merge_group', 'push']);
/** Final run conclusions that never get jobs: invalid workflow, fork run awaiting approval. */
const NO_JOBS = new Set(['cancelled', 'skipped', 'startup_failure', 'action_required']);

/**
 * Read as not started (0 h): a run `queued` with no job, its record and its empty job list each
 * served by GitHub this long after the run's last change. An inference, not a documented state:
 * GitHub bounds a run at 35 days and states no bound for a queued run without jobs. Seen: 3 runs
 * created 2026-12-07 19:16–19:26Z, unchanged 27 h later.
 */
export const NOT_STARTED_MS = 24 * 3600e3;

/** @param {Run} run @param {import('./source.mjs').Jobs} jobs */
const notStarted = (run, jobs) =>
  run.status === 'queued' &&
  jobs.length === 0 &&
  typeof run.updated_at === 'string' &&
  [run.read_at, jobs.served].every(
    (at) =>
      typeof at === 'string' &&
      ms(at) - ms(/** @type {string} */ (run.updated_at)) >= NOT_STARTED_MS,
  );

/**
 * Over: `completed`, or a record that carries its conclusion, its runner and both its times while
 * `status` lags (seen: `in_progress` a day after `completed_at`). Anything less stays unfinished.
 */
const concluded = (/** @type {Job} */ j) =>
  j.status === 'completed' ||
  (j.conclusion !== null &&
    j.runner_name !== null &&
    j.started_at !== null &&
    j.completed_at !== null);

/** GitHub copies a re-run's untouched jobs into the new attempt with the same times. */
export const copyKey = (/** @type {Job} */ j) => `${j.name}|${j.started_at}|${j.completed_at}`;

/**
 * A run's jobs by attempt, ascending, each with its own start (ms): its copies of earlier jobs
 * carry the earlier attempt's dates, so they do not count. Jobs sorted by creation.
 * @param {Job[]} all
 * @returns {Array<{ n: number, jobs: Job[], start: number }>}
 */
export function attemptsOf(all) {
  /** @type {Map<number, Job[]>} */
  const by = new Map();
  for (const j of all) by.set(j.run_attempt, [...(by.get(j.run_attempt) ?? []), j]);
  const prior = new Set();
  return [...by.keys()]
    .sort((a, b) => a - b)
    .map((n) => {
      const jobs = /** @type {Job[]} */ (by.get(n)).sort(
        (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
      );
      const own = jobs.filter((j) => !prior.has(copyKey(j)));
      for (const j of jobs) prior.add(copyKey(j));
      return {
        n,
        jobs,
        start: Math.min(...(own.length ? own : jobs).map((j) => ms(j.created_at))),
      };
    });
}

/**
 * @param {import('./source.mjs').Source} source
 * @param {string} from ISO
 * @param {string} to ISO, exclusive
 * @returns {Promise<Model>}
 */
export async function loadModel(source, from, to) {
  /** @type {string[]} */
  const incomplete = [];
  /** @type {string[]} */
  const final = [];
  const listed = (await source.runs(from, to)).filter(
    (r) => r.created_at >= from && r.created_at < to,
  );
  listed.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
  /** @type {Map<number, Job[]>} */
  const jobsOf = new Map();
  const fetched = await mapLimit(listed, FETCH_LIMIT, (run) => source.jobs(run));
  for (const [i, run] of listed.entries()) {
    // a re-run started after `to` is outside the window: its attempt is dropped below
    const laterRerun = run.run_attempt > 1 && run.run_started_at >= to;
    const jobs = fetched[i];
    if (jobs !== null && notStarted(run, jobs)) {
      final.push(
        `run ${run.id} (${run.workflow}, ${run.created_at}): queued, no job, unchanged since ${run.updated_at}; run served ${run.read_at}, its jobs ${jobs.served} — read as not started, 0 h`,
      );
      jobsOf.set(run.id, jobs);
      continue;
    }
    // a fork run awaiting approval has not run: 0 h, nothing to wait for in this window
    if (run.status !== 'completed' && run.status !== 'action_required' && !laterRerun)
      incomplete.push(`run ${run.id} (${run.workflow}) is ${run.status}`);
    if (jobs === null) {
      incomplete.push(
        `run ${run.id} (${run.workflow}, ${run.created_at}): jobs gone (deleted or expired)`,
      );
      continue;
    }
    if (jobs.length === 0 && !NO_JOBS.has(String(run.conclusion))) {
      incomplete.push(
        `run ${run.id} (${run.workflow}, ${run.conclusion}): completed with no jobs listed`,
      );
    }
    jobsOf.set(run.id, jobs);
  }
  const gatingWorkflows = [
    ...new Set(
      listed
        .filter((r) => (jobsOf.get(r.id) ?? []).some((j) => j.name === GATE_JOB))
        .map((r) => r.workflow),
    ),
  ].sort();

  /** @type {RunX[]} */
  const runs = [];
  for (const run of listed) {
    const all = jobsOf.get(run.id);
    if (!all) continue;
    const gatingWorkflow = gatingWorkflows.includes(run.workflow);
    const gating = gatingWorkflow && GATING_EVENTS.has(run.event);
    // An attempt belongs to the window when it started before `to` (a later re-run of a run
    // created in the window must not change the window's report).
    const seen = new Set();
    /** @type {Attempt[]} */
    const attempts = [];
    for (const { n, jobs, start } of attemptsOf(all)) {
      if (n > 1 && start >= ms(to)) continue;
      const gateJob = jobs.find((j) => j.name === GATE_JOB);
      const gate = gateJob ? gateJob.conclusion : null;
      // gate concluded success/failure ⇒ no run-level cancel: a test job `cancelled` with a runner
      // timed out (traps.md ci-cancelled-vs-timeout) and is red, not superseded.
      const gateRan = gate === 'success' || gate === 'failure';
      /** @type {JobX[]} */
      const xs = [];
      for (const j of jobs) {
        if (!concluded(j))
          incomplete.push(`job ${j.id} (${j.name}) of run ${run.id} is ${j.status}`);
        else if (j.status !== 'completed')
          final.push(
            `job ${j.id} (${j.name}) of run ${run.id}: ${j.status}, yet concluded ${j.conclusion} at ${j.completed_at} — over`,
          );
        const lane = gatingLane(j.name);
        if (gatingWorkflow && lane === null) {
          incomplete.push(
            `job '${j.name}' (run ${run.id}): no lane rule in tools/ci/src/lanes.mjs GATING_LANES`,
          );
        }
        const ran = j.runner_name !== null && j.started_at !== null && j.completed_at !== null;
        if (concluded(j) && j.runner_name !== null && !ran)
          incomplete.push(
            `job ${j.id} (${j.name}) of run ${run.id}: ran on a runner, no start/end time`,
          );
        const key = copyKey(j);
        const duplicate = ran && seen.has(key);
        if (ran) seen.add(key);
        const hours =
          ran && !duplicate
            ? Math.max(
                0,
                ms(/** @type {string} */ (j.completed_at)) -
                  ms(/** @type {string} */ (j.started_at)),
              ) / 3.6e6
            : 0;
        const test = gatingWorkflow && isTestLane(lane) && ran;
        // concluded red by itself: failed, timed out, or `cancelled` in a run whose gate concluded
        const failed = RED.has(String(j.conclusion)) || (j.conclusion === 'cancelled' && gateRan);
        const red = test && failed;
        xs.push({
          ...j,
          lane: reportLane(run.workflow, j.name, gatingWorkflow),
          test,
          browser: test && lane === 'browser',
          hours,
          duplicate,
          failed,
          red,
        });
      }
      attempts.push({ n, jobs: xs, gate });
    }
    const jobs = attempts.flatMap((a) => a.jobs);
    const tests = jobs.filter((j) => j.test && !j.duplicate);
    const heavy = tests.some((j) => j.browser);
    runs.push({
      ...run,
      gating,
      attempts,
      jobs,
      heavy,
      nodeOnly: !heavy && tests.length > 0,
      redTestJobs: tests.filter((j) => j.red),
      concludedTestJob: tests.some((j) => j.red || j.conclusion === 'success'),
    });
  }
  return { from, to, runs, gatingWorkflows, incomplete, final, peakRunning: peakRunning(runs) };
}

/** Most jobs holding a runner at once (all workflows): a lower bound for the slot cap S. */
function peakRunning(/** @type {RunX[]} */ runs) {
  /** @type {Array<[number, number]>} */
  const ev = [];
  for (const r of runs) {
    for (const j of r.jobs) {
      if (j.hours > 0)
        ev.push(
          [ms(/** @type {string} */ (j.started_at)), 1],
          [ms(/** @type {string} */ (j.completed_at)), -1],
        );
    }
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let peak = 0;
  for (const [, d] of ev) {
    cur += d;
    peak = Math.max(peak, cur);
  }
  return peak;
}
