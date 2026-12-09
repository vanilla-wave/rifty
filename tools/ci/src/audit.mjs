// Goal I5 audit: CI test-runner retries, re-rolls of red runs, next runs without a change. Merged
// diffs: diff-audit.mjs. What a rule cannot read is listed, and an unbuilt rule keeps I5 from green.
import { CONFIG_RE, RETRY_RE, code } from './diff-audit.mjs';

/**
 * @typedef {import('./model.mjs').Model} Model
 * @typedef {import('./model.mjs').RunX} RunX
 * @typedef {import('./source.mjs').Source} Source
 * @typedef {import('./source.mjs').Pull} Pull
 * @typedef {import('./diff-audit.mjs').Signal} Signal
 */

const CLI_RETRY_RE = /--retr(?:ies|y)[= ]([^\s"',;]+)/;
const WORKFLOW_RE = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/** Files a retry setting lives in: every runner config, root package.json, workflow files. */
export const isRetrySettingsFile = (/** @type {string} */ path) =>
  CONFIG_RE.test(path) || path === 'package.json' || WORKFLOW_RE.test(path);

/**
 * Retry settings other than literal 0 in one such file (`retries:` / `retry:` in a config,
 * `--retries` elsewhere); a commented-out setting is not one. Also `check:test-oracles`' rule.
 * @param {string} path
 * @param {string} text
 * @returns {{ line: number, text: string }[]}
 */
export function retriesIn(path, text) {
  const yaml = /\.ya?ml$/.test(path);
  const out = [];
  text.split('\n').forEach((line, i) => {
    const src = yaml ? line.replace(/(^|\s)#.*$/, '') : code(line);
    const m = (CONFIG_RE.test(path) ? RETRY_RE : CLI_RETRY_RE).exec(src);
    if (m && m[1].trim().replace(/['"]/g, '') !== '0') out.push({ line: i + 1, text: line.trim() });
  });
  return out;
}

/**
 * Retry settings at a main commit: every Playwright/Vitest config in the tree (`retries:` /
 * `retry:`), `--retries` in root package.json scripts and workflow files. Anything but literal 0
 * is a signal;
 * a listing or file not served is unreadable (missing data, not a signal and not a pass).
 * @param {Source} source
 * @param {string} ref
 * @returns {Promise<{ signals: Signal[], unreadable: string[] }>}
 */
export async function retrySettings(source, ref) {
  /** @type {Signal[]} */
  const out = [];
  /** @type {string[]} */
  const unreadable = [];
  const at = `@${ref.slice(0, 9)}`;
  const tree = await source.tree(ref);
  if (tree === null) return { signals: out, unreadable: [`tree${at} not served`] };
  const paths = [
    ...tree.filter((p) => CONFIG_RE.test(p)),
    'package.json',
    ...tree.filter((p) => WORKFLOW_RE.test(p)),
  ];
  for (const path of paths) {
    const text = await source.file(path, ref);
    if (text === null) {
      unreadable.push(`${path}${at}: listed but not served`);
      continue;
    }
    for (const r of retriesIn(path, text))
      out.push({ kind: 'retries', where: `${path}:${r.line}${at}`, text: r.text });
  }
  return { signals: out, unreadable };
}

/**
 * Re-roll: attempt n > 1 of a gating run whose attempt n − 1 had a red test job. A `ci:rerun`
 * (attempt 2 re-running only the test job its journal marker names) is the user's allowed one
 * (2026-12-06): listed apart, never a signal (map M6). A marker voided later (its re-run did not
 * start) covers nothing.
 * @param {Model} model
 * @param {import('./source.mjs').RerunMark[]} journal
 * @returns {{ signals: Signal[], journaled: string[] }}
 */
export function reRolls(model, journal) {
  /** @type {Signal[]} */
  const signals = [];
  /** @type {string[]} */
  const journaled = [];
  const live = new Set();
  for (const m of journal) live[m.void ? 'delete' : 'add'](`${m.run}:${m.job}`);
  for (const r of model.runs) {
    if (!r.gating) continue;
    for (const a of r.attempts) {
      const prev = r.attempts.find((x) => x.n === a.n - 1);
      if (!prev?.jobs.some((j) => j.red && !j.duplicate)) continue;
      const where = `run ${r.id} attempt ${a.n}`;
      const rerun = a.jobs.filter((j) => j.test && !j.duplicate).map((j) => j.name);
      // a marker names an attempt-1 job id (ci:rerun runs at attempt 1 only): it covers attempt 2
      const marked = prev.jobs.filter((j) => live.has(`${r.id}:${j.id}`)).map((j) => j.name);
      if (rerun.length === 1 && marked.includes(rerun[0])) journaled.push(where);
      else
        signals.push({
          kind: 're-roll',
          where,
          text: `${r.head_branch} @ ${r.head_sha.slice(0, 9)}`,
        });
    }
  }
  return { signals, journaled };
}

/**
 * The PR whose branch a `pull_request` run ran for (branch names are reused: by time span).
 * @param {Pull[]} pulls
 * @param {RunX} run
 * @returns {Pull | null | 'ambiguous'}
 */
export function pullOf(pulls, run) {
  if (run.event !== 'pull_request') return null;
  const open = pulls.filter(
    (p) =>
      p.head_ref === run.head_branch &&
      p.created_at <= run.created_at &&
      (p.closed_at === null || run.created_at <= p.closed_at),
  );
  // two open PRs on one branch name (forks' `patch-1`): the one at this head, else unknown
  if (open.length < 2) return open[0] ?? null;
  const at = open.filter((p) => p.head_sha === run.head_sha);
  return at.length === 1 ? at[0] : 'ambiguous';
}

/**
 * A PR's next gating run after its red run, when the diff since that red changes none of the
 * PR's own files: a re-roll by push. Not read: flake-sentry's issues (map unit 12), so the
 * exception for a run bringing the `main` commits that closed them never applies.
 * @param {Model} model
 * @param {Source} source
 * @param {Pull[]} pulls
 * @returns {Promise<{ signals: Signal[], unknown: string[] }>}
 */
export async function nextRunsWithoutChange(model, source, pulls) {
  /** @type {Signal[]} */
  const signals = [];
  /** @type {string[]} */
  const unknown = [];
  /** @type {Map<number, RunX[]>} */
  const byPr = new Map();
  for (const r of model.runs) {
    const p = r.gating ? pullOf(pulls, r) : null;
    if (p === 'ambiguous')
      unknown.push(`run ${r.id}: branch ${r.head_branch} names several open PRs`);
    else if (p) byPr.set(p.number, [...(byPr.get(p.number) ?? []), r]);
  }
  const pullByNumber = new Map(pulls.map((p) => [p.number, p]));
  for (const [n, runs] of [...byPr].sort((a, b) => a[0] - b[0])) {
    /** @type {Set<string> | null | undefined} */
    let own;
    for (const red of runs) {
      if (red.redTestJobs.length === 0) continue;
      // "after its red": created once the red was out, not a run raced alongside it
      const seen =
        red.redTestJobs
          .map((j) => String(j.completed_at))
          .sort()
          .at(-1) ?? red.created_at;
      const next = runs.find((r) => r.created_at >= seen && r.id !== red.id);
      if (!next) continue;
      if (own === undefined) {
        const files = await source.pullFiles(/** @type {Pull} */ (pullByNumber.get(n)));
        own = files === null ? null : new Set(files.map((f) => f.filename));
      }
      const cmp = await source.compare(red.head_sha, next.head_sha);
      if (own === null || cmp === null || cmp.files === null) {
        unknown.push(`#${n}: run ${red.id} → ${next.id} (files unavailable)`);
        continue;
      }
      // compare diffs from the merge base: after a rebase or amend the red is not an ancestor, and
      // the PR's own commits, replayed, read as a change
      if (cmp.merge_base !== red.head_sha) {
        unknown.push(`#${n}: run ${red.id} → ${next.id} (history rewritten since the red)`);
        continue;
      }
      const ownFiles = own;
      if (!cmp.files.some((f) => ownFiles.has(f))) {
        signals.push({
          kind: 'next run, no own change',
          where: `#${n} run ${red.id} → ${next.id}`,
          text: `${red.head_sha.slice(0, 9)} → ${next.head_sha.slice(0, 9)}: ${cmp.files.length} file(s), none of the PR's`,
        });
      }
    }
  }
  return { signals, unknown };
}
