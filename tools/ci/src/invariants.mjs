// I1–I4 of docs/backlog/epics/ci-throughput-5x/goal.md over a window model. Each figure carries
// its threshold and the caveats of its method; data the rule cannot read is listed, never zero.
import { requiresHeavyCi } from '../../checks/ci-change-scope.mjs';
import { GATE_JOB, gatingLane } from './lanes.mjs';
import { FETCH_LIMIT, mapLimit } from './model.mjs';

/**
 * @typedef {import('./model.mjs').Model} Model
 * @typedef {import('./model.mjs').RunX} RunX
 * @typedef {import('./model.mjs').JobX} JobX
 * @typedef {import('./source.mjs').Source} Source
 * @typedef {import('./source.mjs').Pull} Pull
 * @typedef {{ run: RunX, job: JobX, ids: string[] | null, flaky: string[] }} Red
 * @typedef {'other-tree' | 'log-gone' | 'no-id' | 'ancestry' | 'no-reexec'} VerdictKind
 * @typedef {{ red: Red, nonPr: boolean, why: string, noReexec: boolean, kind: VerdictKind }} Verdict noReexec: non-PR only for want of clause 1's re-execution step
 * @typedef {{
 *   id: string, title: string, value: string, threshold: string,
 *   verdict: 'green' | 'red' | 'not computed', caveats: string[], details: string[], missing: string[],
 * }} Invariant missing = its inputs the API did not serve (then never green)
 */

/** Goal I1: 5 × the peak day's merged PRs (19, 2026-11-29). */
export const PEAK_PACE = 95;
export const U_MAX = 0.7;
/** Goal I1's S as the goal records it: measured 2026-12-05/06, before the repo moved to the org. */
export const GOAL_SLOTS = 20;
export const GOAL_SLOTS_SOURCE =
  "the goal's recorded measurement (Decisions 2026-12-06), taken before the repo moved to the org rifty-labs";
export const I2_MAX = 0.03;
export const I3_MAX_MIN = 25;

const ms = (/** @type {string} */ s) => Date.parse(s);
const pct = (/** @type {number} */ x) => `${(100 * x).toFixed(1)}%`;

/** @param {number[]} xs @param {number} p */
export function quantile(xs, p) {
  if (xs.length === 0) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

/**
 * Failing test ids of every red test job in the gating workflow (any event).
 * @param {Model} model
 * @param {Source} source
 * @returns {Promise<Red[]>}
 */
export async function loadReds(model, source) {
  const pairs = model.runs.flatMap((run) => run.redTestJobs.map((job) => ({ run, job })));
  const logs = await mapLimit(pairs, FETCH_LIMIT, (p) => source.log(p.job.id));
  /** @type {Red[]} */
  const reds = pairs.map(({ run, job }, i) => {
    const log = logs[i];
    if (log === null) return { run, job, ids: null, flaky: [] };
    return { run, job, ids: log.failed, flaky: log.flaky };
  });
  return reds;
}

/** `gh-readonly-queue/main/pr-<N>-<base sha>` → N */
const queuedPr = (/** @type {string} */ branch) =>
  Number(/^gh-readonly-queue\/[^/]+\/pr-(\d+)-/.exec(branch)?.[1] ?? Number.NaN);

/**
 * The branch a run's change lives on: a queue candidate's is its PR's head branch (each candidate
 * has a branch of its own, `gh-readonly-queue/main/pr-<N>-<base sha>`), any other run's its own.
 * From the PR list, closed PRs included: a run's `pull_requests` empties once its PR closes.
 * @param {Pull[]} pulls
 */
function changeBranch(pulls) {
  const head = new Map(pulls.map((p) => [p.number, p.head_ref]));
  return (/** @type {RunX} */ r) =>
    (r.event === 'merge_group' && head.get(queuedPr(r.head_branch))) || r.head_branch;
}

/**
 * Goal I2's non-PR rule. Clause 1 (in-job re-execution) needs a ci.yml step not shipped yet, so
 * every red test job is non-PR (goal fail-closed: "re-execution step did not complete");
 * `noReexec` marks the ones clause 2 and the other fail-closed cases (no log, no failing id,
 * undecidable ancestry) would not make non-PR. Clause 2: one failing id red in the window on a
 * tree without this run's diff; another run of the same PR (its branch or its queue candidates,
 * `changeBranch`) carries that diff (a rebase or amend rewrites its commits, not its change), so
 * it is never that evidence.
 * @param {Red[]} reds
 * @param {{ lacksDiff(run: RunX, other: string): Promise<boolean | null> }} anc
 * @param {Pull[]} pulls every PR (a candidate's PR → its branch)
 * @returns {Promise<Map<JobX, Verdict>>}
 */
export async function classifyReds(reds, anc, pulls) {
  const branch = changeBranch(pulls);
  /** @type {Map<string, Red[]>} */
  const byId = new Map();
  for (const r of reds) for (const id of r.ids ?? []) byId.set(id, [...(byId.get(id) ?? []), r]);
  /** @type {Map<JobX, Verdict>} */
  const out = new Map();
  for (const red of reds) {
    if (red.ids === null) {
      out.set(red.job, {
        red,
        nonPr: true,
        why: 'fail-closed: log gone',
        noReexec: false,
        kind: 'log-gone',
      });
      continue;
    }
    if (red.ids.length === 0) {
      out.set(red.job, {
        red,
        nonPr: true,
        why: 'fail-closed: no failing test id in the log',
        noReexec: false,
        kind: 'no-id',
      });
      continue;
    }
    /** @type {Verdict | null} */
    let verdict = null;
    let unknown = false;
    for (const id of red.ids) {
      for (const other of byId.get(id) ?? []) {
        if (other.run.id === red.run.id) continue;
        if (red.run.head_branch !== 'main' && branch(other.run) === branch(red.run)) continue;
        const lacks = await anc.lacksDiff(red.run, other.run.head_sha);
        if (lacks === true) {
          verdict = {
            red,
            nonPr: true,
            why: `'${id}' red in run ${other.run.id} on a tree without this diff`,
            noReexec: false,
            kind: 'other-tree',
          };
          break;
        }
        if (lacks === null) unknown = true;
      }
      if (verdict) break;
    }
    out.set(
      red.job,
      verdict ??
        (unknown
          ? {
              red,
              nonPr: true,
              why: 'fail-closed: ancestry undecidable (commit gone from the API)',
              noReexec: false,
              kind: 'ancestry',
            }
          : {
              red,
              nonPr: true,
              why: 'fail-closed: no re-execution step; ids red only on trees carrying this diff',
              noReexec: true,
              kind: 'no-reexec',
            }),
    );
  }
  return out;
}

/**
 * @param {Model} model
 * @param {{ merged: Pull[], off: Pull[] }} prs merged into main in the window / merged elsewhere
 * @param {Map<number, boolean | null>} docsOnly PR number → docs-only (null = files unknown)
 * @param {number} slots S
 * @param {string} slotsSource where S comes from
 * @returns {Invariant}
 */
export function i1(model, { merged, off }, docsOnly, slots, slotsSource) {
  const all = sum(model.runs.flatMap((r) => r.jobs).map((j) => j.hours));
  const ci = sum(
    model.runs
      .filter((r) => model.gatingWorkflows.includes(r.workflow))
      .flatMap((r) => r.jobs)
      .map((j) => j.hours),
  );
  const bound = (/** @type {number} */ s) => (U_MAX * 24 * s) / PEAK_PACE;
  const budget = bound(slots);
  const peak = model.peakRunning;
  const n = merged.length;
  const perPr = n > 0 ? all / n : Number.POSITIVE_INFINITY;
  const docs = merged.filter((p) => docsOnly.get(p.number) === true).length;
  const unknown = merged.filter((p) => docsOnly.get(p.number) === null).map((p) => `#${p.number}`);
  const code = n - docs;
  return {
    id: 'I1',
    title: 'runner-hours per merged PR × 95 ≤ 0.7 × 24 × S',
    value: `${perPr.toFixed(2)} h/PR (${all.toFixed(1)} h / ${n} merged PRs); CI workflow only ${(n ? ci / n : 0).toFixed(2)}`,
    threshold: `≤ ${budget.toFixed(2)} h/PR at S = ${slots}`,
    // the verdict is judged at the goal's S (its meaning is the user's); the org's cap is unmeasured,
    // so a pass is not a pass
    verdict: perPr <= budget ? 'not computed' : 'red',
    caveats: [
      `S = ${slots}: ${slotsSource}. The cap of the account running these jobs is unmeasured: no saturation probe, no record of it read. Within the bound reads not computed, over it red.`,
      `Observed peak of jobs holding a runner at once: ${peak} (a lower bound on the cap)${peak > slots ? `, above S = ${slots}` : ''}.`,
      ...(peak > slots && n > 0
        ? [
            `Information, not a verdict: at S = ${peak} (observed peak, a lower bound on the cap) the bound would be ${bound(peak).toFixed(2)} h/PR — this window's ${perPr.toFixed(2)} would ${perPr <= bound(peak) ? 'pass' : 'not pass'}.`,
          ]
        : []),
      'Extrapolation: h/PR measured at the window pace, U modelled; queue wait at 5× is not observed.',
      `Merged PR = merged into main, its merge commit on main's first-parent chain; not counted: ${off.length ? off.map((p) => `#${p.number}`).join(' ') : 'none'} (stacked or merged elsewhere).`,
      `Unit of work = merged PR (map Open questions): ${docs} of ${n} docs-only${unknown.length ? ` (${unknown.length} unknown: ${unknown.join(' ')})` : ''}; per code PR ${(code ? all / code : 0).toFixed(2)} h.`,
      'Other repos of the account share S and are not counted (goal).',
    ],
    details: [],
    missing: [],
  };
}

/**
 * @param {Model} model
 * @param {Map<JobX, Verdict>} verdicts
 * @returns {Invariant}
 */
export function i2(model, verdicts) {
  const gating = model.runs.filter((r) => r.gating && r.concludedTestJob);
  /** @param {(v: Verdict) => boolean} counts */
  const nonPrRun = (counts) => (/** @type {RunX} */ r) =>
    r.redTestJobs.some((j) => {
      const v = verdicts.get(j);
      return v?.nonPr === true && counts(v);
    });
  const heavy = gating.filter((r) => r.heavy);
  const heavyNonPr = heavy.filter(nonPrRun(() => true));
  const withoutGap = heavy.filter(nonPrRun((v) => !v.noReexec));
  const nodeOnly = gating.filter((r) => r.nodeOnly);
  const nodeNonPr = nodeOnly.filter(nonPrRun(() => true));
  const share = heavy.length ? heavyNonPr.length / heavy.length : 0;
  const v = [...verdicts.values()].filter((x) => x.red.run.gating);
  const gap = v.filter((x) => x.noReexec);
  const closed = v.filter((x) => !x.noReexec && x.why.startsWith('fail-closed'));
  return {
    id: 'I2',
    title: 'heavy runs with ≥ 1 non-PR red job ≤ 3% of heavy runs',
    value: `${pct(share)} (${heavyNonPr.length} / ${heavy.length} heavy runs); node-only ${pct(nodeOnly.length ? nodeNonPr.length / nodeOnly.length : 0)} (${nodeNonPr.length} / ${nodeOnly.length}, no threshold)`,
    threshold: '≤ 3.0%',
    verdict: heavy.length === 0 ? 'not computed' : share <= I2_MAX ? 'green' : 'red',
    caveats: [
      `Clause 1's re-execution step is not in ci.yml: no red reaches PR-caused (goal fail-closed). By clause 2 and the other fail-closed cases alone: ${pct(heavy.length ? withoutGap.length / heavy.length : 0)} (${withoutGap.length} / ${heavy.length}) — what the value falls to at most when the step proves every other red PR-caused.`,
      `Red test jobs: ${v.length}; non-PR by clause 2 ${v.length - gap.length - closed.length}, fail-closed ${closed.length} (no log, no id, ancestry), for want of re-execution ${gap.length}.`,
      'A run counts once over all its attempts in the window; a re-run never adds a green.',
    ],
    details: [...closed, ...v.filter((x) => !closed.includes(x))].map(
      (x) =>
        `run ${x.red.run.id} '${x.red.job.name}' (${x.red.run.event} ${x.red.run.head_branch}) — ${x.why}`,
    ),
    missing: [],
  };
}

/**
 * @param {Model} model
 * @returns {Invariant}
 */
export function i3(model) {
  /** @type {number[]} */
  const walls = [];
  /** @type {number[]} green heavy PR runs: full runs before the queue, never a candidate's */
  const prWalls = [];
  for (const r of model.runs) {
    // the candidate's run is the merge queue's (ADR-0588); a PR run is not one, nor a main push
    if (!r.gating || !r.heavy || (r.event !== 'pull_request' && r.event !== 'merge_group'))
      continue;
    // the run's verdict is its latest in-window attempt's gate: none (cancelled) or red is not green
    const gate = r.attempts.at(-1)?.jobs.find((j) => j.name === GATE_JOB);
    if (gate?.conclusion === 'success' && gate.completed_at)
      (r.event === 'merge_group' ? walls : prWalls).push(
        (ms(/** @type {string} */ (gate.completed_at)) - ms(r.created_at)) / 60_000,
      );
  }
  const p50 = quantile(walls, 0.5);
  return {
    id: 'I3',
    title: 'green full gate run wall p50 ≤ 25 min, created → CI gate completed',
    value: `p50 ${p50.toFixed(0)} min, p90 ${quantile(walls, 0.9).toFixed(0)} min (n = ${walls.length})`,
    threshold: `p50 ≤ ${I3_MAX_MIN} min`,
    verdict: walls.length === 0 ? 'not computed' : p50 <= I3_MAX_MIN ? 'green' : 'red',
    caveats: [
      "Full run = the candidate's: a `merge_group` (merge queue, ADR-0588) gating run where a browser test job ran and its latest `CI gate` concluded success; a re-attempt's wall starts at the run's creation; a queue run's wall excludes its wait in the queue.",
      `Not candidates, not counted: green heavy \`pull_request\` runs ${prWalls.length}${prWalls.length ? ` (p50 ${quantile(prWalls, 0.5).toFixed(0)} min, p90 ${quantile(prWalls, 0.9).toFixed(0)} min)` : ''}.`,
    ],
    details: [],
    missing: [],
  };
}

const PR_MERGES = new Set(['pr_merge', 'merge_queue_merge']);

/**
 * @param {Model} model
 * @param {Source} source
 * @param {import('./history.mjs').Main} main
 * @param {Pull[]} pulls
 * @returns {Promise<Invariant>}
 */
export async function i4(model, source, main, pulls) {
  const inWindow = main.chain.filter((c) => c.at >= model.from && c.at < model.to);
  const byMerge = new Map(
    pulls
      .filter((p) => p.base_ref === 'main' && p.merged_at && p.merge_commit_sha)
      .map((p) => [p.merge_commit_sha, p]),
  );
  /** @type {string[]} */
  const bad = [];
  /** @type {string[]} */
  const missing = [];
  for (const c of inWindow) {
    // every commit a PR merge brought (a rebase merge brings several) is that PR's; a merge no
    // merged PR into main names is unknown, never judged as a direct push
    const merge = PR_MERGES.has(c.update.type);
    const pr = byMerge.get(merge ? c.update.after : c.sha);
    if (merge && !pr) {
      missing.push(
        `${c.sha.slice(0, 9)}: reached main by ${c.update.type} ${c.update.after.slice(0, 9)}, no PR merged into main names it`,
      );
      continue;
    }
    // a queue merge fast-forwards main to the candidate it tested: its verdict is that
    // `merge_group` run's gate on the very commit (ADR-0588), not the PR head's admission gate
    const queued = c.update.type === 'merge_queue_merge';
    const sha = queued ? c.sha : pr ? pr.head_sha : c.sha;
    const event = queued ? 'merge_group' : pr ? 'pull_request' : null;
    const runs = (await source.runsForSha(sha)).filter(
      (r) =>
        model.gatingWorkflows.includes(r.workflow) &&
        (event ? r.event === event : true) &&
        r.created_at <= c.at,
    );
    /** @type {import('./source.mjs').Job[]} */
    const gates = [];
    /** @type {string[]} */
    const gone = [];
    for (const run of runs) {
      const jobs = await source.jobs(run);
      if (jobs === null) gone.push(`run ${run.id}`);
      else gates.push(...jobs.filter((j) => j.name === GATE_JOB));
    }
    gates.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
    // The `CI gate` check GitHub showed for the SHA when main moved onto it: the latest one
    // created by then (any run, any attempt — a new run's gate exists only once its lanes are
    // done), green if it succeeded by then.
    const last = gates.filter((j) => j.created_at <= c.at).at(-1);
    const green =
      last?.conclusion === 'success' && last.completed_at !== null && last.completed_at <= c.at;
    if (gone.length) missing.push(`${c.sha.slice(0, 9)}: jobs gone for ${gone.join(', ')}`);
    else if (!green)
      bad.push(
        queued && pr
          ? `#${pr.number} merged by the queue ${c.at} (${c.sha.slice(0, 9)}) without a green merge_group CI gate on that commit`
          : pr
            ? `#${pr.number} merged ${c.at} (${c.sha.slice(0, 9)}) without a green CI gate on head ${sha.slice(0, 9)}`
            : `${c.sha.slice(0, 9)} pushed to main ${c.at} without a green CI gate of its own`,
      );
  }
  return {
    id: 'I4',
    title: 'every commit reaching main had a green CI gate at that time',
    value: `${bad.length} of ${inWindow.length} main commits without one`,
    threshold: '0',
    verdict: bad.length === 0 ? 'green' : 'red',
    caveats: [
      "Commits = main first-parent chain, each at the time GitHub's activity log records main moving onto it. A merge-queue merge: green = its `merge_group` run's `CI gate` on that commit. Otherwise green = the `CI gate` check GitHub showed for the PR's final head (every commit its merge brought; a direct push: its SHA) when it reached main — the latest gate created by then, succeeded by then. A draft-light run's gate counts like any other (goal: 'had a green CI gate'); whether a light gate should is the goal owner's call.",
      'A run deleted by hand leaves no trace in the API: its gate is read as never there (no green), not as missing.',
    ],
    details: bad,
    missing,
  };
}

/**
 * Docs-only per merged PR by the CI change-scope rule (tools/checks/ci-change-scope.mjs).
 * @param {Source} source
 * @param {Pull[]} merged
 */
export async function docsOnlyOf(source, merged) {
  /** @type {Map<number, boolean | null>} */
  const out = new Map();
  for (const p of merged) {
    const files = await source.pullFiles(p);
    out.set(p.number, files === null ? null : !requiresHeavyCi(files.map((f) => f.filename)));
  }
  return out;
}

/** @param {number[]} xs */
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * Merge-queue candidates (`merge_group` runs, ADR-0588) by outcome, so wasted candidates show:
 * passed; ejected by a red the candidate's diff explains (every failing id red only on trees
 * carrying it, or a red with no test job: static, build, scope); ejected by a non-PR red (an id
 * also red on a tree without the diff, or unclassified: no log, no id, ancestry); no verdict (no
 * gate concluded: queue timeout, dequeue, cancel). Re-enqueued = a PR's candidate after its
 * ejected one. Each run's latest attempt in the window.
 * @param {Model} model
 * @param {Map<JobX, Verdict>} verdicts
 */
export function queueOutcomes(model, verdicts) {
  /** @type {Record<'passed' | 'pr' | 'nonPr' | 'none', number[]>} */
  const by = { passed: [], pr: [], nonPr: [], none: [] };
  /** @type {number[]} candidates whose static stage went red (ADR-0323 correction 2026-12-07:
   * revisit lanes-beside-static at 2 in a week) */
  const staticRed = [];
  /** @type {Map<number, string[]>} PR → its candidates' outcomes, oldest first */
  const prs = new Map();
  for (const r of model.runs) {
    if (!r.gating || r.event !== 'merge_group') continue;
    const last = r.attempts.at(-1);
    const reds = (last?.jobs ?? []).filter((j) => j.red && !j.duplicate);
    const outcome =
      last?.gate === 'success'
        ? 'passed'
        : last?.gate !== 'failure'
          ? 'none'
          : reds.some((j) => verdicts.get(j)?.kind !== 'no-reexec' && verdicts.has(j))
            ? 'nonPr'
            : 'pr';
    by[/** @type {keyof typeof by} */ (outcome)].push(r.id);
    // `red` marks test jobs only; `failed` is the same reading for the static job
    if ((last?.jobs ?? []).some((j) => j.failed && gatingLane(j.name) === 'static'))
      staticRed.push(r.id);
    const n = queuedPr(r.head_branch);
    prs.set(n, [...(prs.get(n) ?? []), outcome]);
  }
  const reEnqueued = [...prs]
    .filter(([, o]) => o.slice(0, -1).some((x) => x !== 'passed'))
    .map(([n]) => (Number.isNaN(n) ? 'branch without a PR number' : `#${n}`));
  return { ...by, staticRed, reEnqueued };
}

/**
 * Runner-hours by lane and by cause (one cause per attempt, mechanical).
 * @param {Model} model
 * @param {Map<JobX, Verdict>} verdicts
 */
export function hoursBreakdown(model, verdicts) {
  /** @type {Map<string, number>} */
  const lane = new Map();
  /** @type {Map<string, number>} */
  const cause = new Map();
  const add = (
    /** @type {Map<string, number>} */ m,
    /** @type {string} */ k,
    /** @type {number} */ h,
  ) => m.set(k, (m.get(k) ?? 0) + h);
  for (const r of model.runs) {
    for (const a of r.attempts) {
      const h = sum(a.jobs.map((j) => j.hours));
      for (const j of a.jobs) add(lane, j.lane, j.hours);
      add(cause, attemptCause(model, r, a, verdicts), h);
    }
  }
  const sorted = (/** @type {Map<string, number>} */ m) =>
    [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  return { total: sum([...lane.values()]), lane: sorted(lane), cause: sorted(cause) };
}

/**
 * @param {Model} model
 * @param {RunX} r
 * @param {import('./model.mjs').Attempt} a
 * @param {Map<JobX, Verdict>} verdicts
 */
function attemptCause(model, r, a, verdicts) {
  if (!model.gatingWorkflows.includes(r.workflow)) return `other workflow: ${r.workflow}`;
  if (!r.gating) return `non-gating event: ${r.event}`;
  const where = r.event === 'push' ? 'main push' : r.event === 'merge_group' ? 'queue' : 'PR';
  if (a.n > 1) return `${where}: re-attempt (run_attempt > 1)`;
  const reds = a.jobs.filter((j) => j.red && !j.duplicate);
  if (reds.some((j) => verdicts.get(j)?.nonPr)) return `${where}: red, non-PR`;
  if (reds.length) return `${where}: red, PR-caused`;
  if (a.gate === 'success') return `${where}: green`;
  if (a.gate === 'failure') return `${where}: red, no test job (static/scope/draft)`;
  return `${where}: cancelled (superseded)`;
}
