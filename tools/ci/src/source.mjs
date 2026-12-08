// The report's data source over the GitHub REST API. Returns plain records; a resource GitHub
// no longer has comes back as `null` (the report lists it as missing data), never as empty.
// Lists that change over time are fetched `volatile` (keyed by window, re-read on --refresh).
import { IncompleteDataError, MissingError } from './github.mjs';
import { LOG_READER, readLogBody } from './log-reader.mjs';
import { marks } from './rerun.mjs';

/**
 * @typedef {{
 *   id: number, workflow: string, event: string, head_sha: string, head_branch: string,
 *   created_at: string, run_attempt: number, run_started_at: string, status: string,
 *   conclusion: string | null, head_repo: string | null, updated_at?: string, read_at?: string | null,
 * }} Run workflow: the workflow's own `name:` (a run's `name` is its `run-name:`, per run for
 *   flake-sentry); head_repo: `owner/name` the head commit lives in (a fork PR's is the fork);
 *   read_at: when GitHub served this record (null: a snapshot kept before that was recorded)
 * @typedef {Omit<Run, 'workflow' | 'head_repo' | 'read_at'> & { name: string, workflow_id: number, head_repository?: { full_name: string } | null }} ApiRun
 * @typedef {{
 *   id: number, name: string, run_attempt: number, status: string, conclusion: string | null,
 *   created_at: string, started_at: string | null, completed_at: string | null, runner_name: string | null,
 * }} Job
 * @typedef {Job[] & { served?: string | null }} Jobs served: when GitHub served the list (null: unknown)
 * @typedef {{
 *   number: number, base_ref: string, head_ref: string, head_sha: string, created_at: string,
 *   closed_at: string | null, merged_at: string | null, merge_commit_sha: string | null,
 * }} Pull
 * @typedef {{ sha: string, commit: { committer: { date: string } }, parents: Array<{ sha: string }> }} ApiCommit
 * @typedef {{ filename: string, patch: string | null }} PullFile
 * @typedef {{ sha: string, date: string, parents: string[] }} Commit
 * @typedef {{ status: string, merge_base: string, files: string[] | null }} Compare
 * @typedef {{ before: string, after: string, at: string, type: string }} RefUpdate
 * @typedef {import('./rerun.mjs').Mark} RerunMark a `ci:rerun` journal marker
 * @typedef {{
 *   runs(from: string, to: string): Promise<Run[]>,
 *   jobs(run: { id: number, run_attempt: number, status: string }): Promise<Jobs | null>,
 *   log(jobId: number): Promise<import('./log-reader.mjs').LogDigest | null>,
 *   pulls(): Promise<Pull[]>,
 *   pullFiles(pull: Pull): Promise<PullFile[] | null>,
 *   compare(base: string, head: string): Promise<Compare | null>,
 *   mainLog(since: string): Promise<RefUpdate[]>,
 *   mainCommits(since: string): Promise<Commit[]>,
 *   commit(sha: string): Promise<Commit | null>,
 *   runsForSha(sha: string): Promise<Run[]>,
 *   tree(ref: string): Promise<string[] | null>,
 *   file(path: string, ref: string): Promise<string | null>,
 *   fileCommits(path: string, ref: string, since: string, until: string): Promise<string[] | null>,
 *   commitPulls(sha: string): Promise<number[] | null>,
 *   rerunJournal(since: string): Promise<RerunMark[]>,
 * }} Source
 */

const RUNS_CAP = 1000; // the runs list API serves at most 1000 results per filter

/**
 * @param {Map<number, string>} names workflow id → its `name:`
 * @param {string | null} readAt
 */
const toRun = (names, readAt) => (/** @type {ApiRun} */ r) => ({
  id: r.id,
  // a workflow GitHub no longer lists: its run's name (the workflow's unless it sets run-name)
  workflow: names.get(r.workflow_id) ?? r.name,
  event: r.event,
  head_sha: r.head_sha,
  head_branch: r.head_branch,
  created_at: r.created_at,
  run_attempt: r.run_attempt,
  run_started_at: r.run_started_at,
  status: r.status,
  conclusion: r.conclusion,
  head_repo: r.head_repository?.full_name ?? null,
  updated_at: r.updated_at,
  read_at: readAt,
});

/** @param {ApiCommit} c @returns {Commit} */
const toCommit = (c) => ({
  sha: c.sha,
  date: c.commit.committer.date,
  parents: c.parents.map((p) => p.sha),
});
const VOLATILE = { volatile: true };

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T | null>}
 */
async function orMissing(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof MissingError) return null;
    throw error;
  }
}

/**
 * @param {import('./github.mjs').Client} client
 * @param {string} repo `owner/name`
 * @param {{ workflows?: string[] }} [opts] workflows: list only those workflows' runs (file names or ids)
 * @returns {Source}
 */
export function githubSource(client, repo, opts = {}) {
  const base = `/repos/${repo}`;
  const runsPaths = opts.workflows?.length
    ? opts.workflows.map((w) => `${base}/actions/workflows/${encodeURIComponent(w)}/runs`)
    : [`${base}/actions/runs`];

  /** @type {Promise<Map<number, string>> | null} */
  let names = null;
  /** The repo's workflows by id → `name:`, read once. */
  const workflowNames = () => {
    names ??= client
      .list(`${base}/actions/workflows`, 'workflows', VOLATILE)
      .then((ws) => new Map(ws.map((w) => [Number(w.id), String(w.name)])));
    return names;
  };

  /** @param {string} runsPath @param {string} from @param {string} to @returns {Promise<Run[]>} */
  async function runsOf(runsPath, from, to) {
    const q = `${runsPath}?created=${encodeURIComponent(`${from}..${to}`)}`;
    const head = JSON.parse((await client.get(`${q}&per_page=1&page=1`, VOLATILE)).body);
    if (Number(head.total_count) >= RUNS_CAP) {
      const mid = new Date((Date.parse(from) + Date.parse(to)) / 2)
        .toISOString()
        .replace(/\.\d+Z$/, 'Z');
      if (mid === from || mid === to)
        throw new IncompleteDataError(`${q}: ≥ ${RUNS_CAP} runs in one second`);
      const a = await runsOf(runsPath, from, mid);
      const b = await runsOf(runsPath, mid, to);
      return [...new Map([...a, ...b].map((r) => [r.id, r])).values()];
    }
    const { items, served } = await client.listServed(q, 'workflow_runs', VOLATILE);
    return /** @type {ApiRun[]} */ (/** @type {unknown} */ (items)).map(
      toRun(await workflowNames(), served),
    );
  }

  return {
    async runs(from, to) {
      /** @type {Run[]} */
      const out = [];
      for (const p of runsPaths) out.push(...(await runsOf(p, from, to)));
      return out;
    },
    // Per attempt, not `jobs?filter=all`: the latter 502s on some multi-attempt runs (run
    // 45769582066, 95 jobs, every try) while each attempt's list serves.
    jobs: (run) =>
      orMissing(async () => {
        /** @type {Jobs} */
        const out = Object.assign([], { served: /** @type {string | null} */ (null) });
        for (let n = 1; n <= run.run_attempt; n++) {
          // an earlier attempt, or the last one of a completed run, never changes
          const done = n < run.run_attempt || run.status === 'completed';
          const { items: jobs, served } = await client.listServed(
            `${base}/actions/runs/${run.id}/attempts/${n}/jobs`,
            'jobs',
            { volatile: !done },
          );
          // the earliest attempt list's; unknown once one has none
          if (n === 1 || served === null || (out.served !== null && served < out.served))
            out.served = n === 1 || out.served !== null ? served : null;
          for (const j of jobs) {
            out.push({
              id: /** @type {number} */ (j.id),
              name: /** @type {string} */ (j.name),
              run_attempt: /** @type {number} */ (j.run_attempt),
              status: /** @type {string} */ (j.status),
              conclusion: /** @type {string | null} */ (j.conclusion),
              created_at: /** @type {string} */ (j.created_at),
              started_at: /** @type {string | null} */ (j.started_at),
              completed_at: /** @type {string | null} */ (j.completed_at),
              runner_name: /** @type {string | null} */ (j.runner_name) || null,
            });
          }
        }
        return out;
      }),
    // read as a stream: a job log can pass the longest string V8 makes (job 146935919968, 1 GB)
    log: (jobId) =>
      orMissing(() => client.reduce(`${base}/actions/jobs/${jobId}/logs`, LOG_READER, readLogBody)),
    // every PR, oldest first: a PR created or updated while paging lands after the pages read
    // (seen twice, deduped), never moves onto one already read
    async pulls() {
      const raw = await client.list(
        `${base}/pulls?state=all&sort=created&direction=asc`,
        undefined,
        VOLATILE,
      );
      return raw
        .map((/** @type {Record<string, unknown>} */ r) => {
          const p =
            /** @type {{ number: number, base: { ref: string }, head: { ref: string, sha: string }, created_at: string, closed_at: string | null, merged_at: string | null, merge_commit_sha: string | null }} */ (
              /** @type {unknown} */ (r)
            );
          return {
            number: p.number,
            base_ref: p.base.ref,
            head_ref: p.head.ref,
            head_sha: p.head.sha,
            created_at: p.created_at,
            closed_at: p.closed_at,
            merged_at: p.merged_at,
            merge_commit_sha: p.merge_commit_sha,
          };
        })
        .sort((a, b) => a.number - b.number);
    },
    pullFiles: (pull) =>
      orMissing(async () => {
        const n = pull.number;
        // a merged PR's diff is fixed; an open one's moves
        const files = await client.list(`${base}/pulls/${n}/files`, undefined, {
          volatile: pull.merged_at === null,
        });
        // the API stops at 3000 files: a truncated list is missing data, not a smaller diff
        if (files.length >= 3000) throw new MissingError(`PR #${n} files`, 206);
        return files.map((f) => ({
          filename: /** @type {string} */ (f.filename),
          patch: typeof f.patch === 'string' ? f.patch : null,
        }));
      }),
    compare: (a, b) =>
      orMissing(async () => {
        const json = JSON.parse(
          (await client.get(`${base}/compare/${a}...${b}?per_page=100`)).body,
        );
        const files = json.files ?? [];
        return {
          status: json.status,
          merge_base: json.merge_base_commit.sha,
          // the API stops at 300 files: null = unknown, never a shorter diff
          files:
            files.length >= 300
              ? null
              : files.map((/** @type {{ filename: string }} */ f) => f.filename),
        };
      }),
    // updates of main, newest first, down to the first one before `since` (cursor-paged)
    async mainLog(since) {
      /** @type {RefUpdate[]} */
      const out = [];
      let cursor = '';
      for (;;) {
        const { body, link } = await client.get(
          `${base}/activity?ref=refs%2Fheads%2Fmain&per_page=100${cursor}`,
          VOLATILE,
        );
        for (const a of /** @type {Array<{ before: string, after: string, timestamp: string, activity_type: string }>} */ (
          JSON.parse(body)
        )) {
          out.push({ before: a.before, after: a.after, at: a.timestamp, type: a.activity_type });
          if (a.timestamp < since) return out;
        }
        const next = link?.match(/[?&]after=([^&>]+)[^>]*>;\s*rel="next"/);
        if (!next) return out;
        cursor = `&after=${next[1]}`;
      }
    },
    // commits on main dated since `since` (a prefetch: dates are the committer's, not trusted)
    async mainCommits(since) {
      const raw = await client.list(
        `${base}/commits?sha=main&since=${encodeURIComponent(since)}`,
        undefined,
        VOLATILE,
      );
      return /** @type {ApiCommit[]} */ (/** @type {unknown} */ (raw)).map(toCommit);
    },
    commit: (sha) =>
      orMissing(async () =>
        toCommit(JSON.parse((await client.get(`${base}/commits/${sha}`)).body)),
      ),
    // `ci:rerun` journal markers, oldest comment first, in comments updated since `since`
    async rerunJournal(since) {
      const raw = await client.list(
        `${base}/issues/comments?since=${encodeURIComponent(since)}&sort=created&direction=asc`,
        undefined,
        VOLATILE,
      );
      return raw.flatMap((c) => marks(String(c.body)));
    },
    async runsForSha(sha) {
      const { items, served } = await client.listServed(
        `${base}/actions/runs?head_sha=${sha}`,
        'workflow_runs',
        VOLATILE,
      );
      return /** @type {ApiRun[]} */ (/** @type {unknown} */ (items)).map(
        toRun(await workflowNames(), served),
      );
    },
    // every file path at a commit; a truncated tree is missing data, not a smaller repo
    tree: (ref) =>
      orMissing(async () => {
        const json = JSON.parse((await client.get(`${base}/git/trees/${ref}?recursive=1`)).body);
        if (json.truncated) throw new MissingError(`tree ${ref} truncated`, 206);
        return json.tree
          .filter((/** @type {{ type: string }} */ e) => e.type === 'blob')
          .map((/** @type {{ path: string }} */ e) => e.path);
      }),
    file: (path, ref) =>
      orMissing(async () => {
        const json = JSON.parse((await client.get(`${base}/contents/${path}?ref=${ref}`)).body);
        return Buffer.from(json.content, 'base64').toString('utf8');
      }),
    // commits of `ref`'s history touching `path` in [since, until]; `ref` a SHA, so fixed
    fileCommits: (path, ref, since, until) =>
      orMissing(async () =>
        (
          await client.list(
            `${base}/commits?sha=${ref}&path=${encodeURIComponent(path)}&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`,
          )
        ).map((c) => /** @type {string} */ (c.sha)),
      ),
    commitPulls: (sha) =>
      orMissing(async () =>
        (await client.list(`${base}/commits/${sha}/pulls`)).map(
          (p) => /** @type {number} */ (p.number),
        ),
      ),
  };
}
