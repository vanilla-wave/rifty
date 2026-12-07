#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { QUEUE_PROOF_JOBS } from './ci-gate.mjs';

const DOCUMENT_BASENAMES = new Set([
  'AGENTS.MD',
  'CHANGELOG.MD',
  'CLAUDE.MD',
  'CODE_OF_CONDUCT.MD',
  'CONTRIBUTING.MD',
  'LICENSE',
  'LICENSE.MD',
  'LICENSE.TXT',
  'README.MD',
  'README.MDX',
  'SECURITY.MD',
]);

// Agent instructions and workflows (`.agents/`, `.claude/`) are prose/prompts no
// lane exercises: documentation for the heavy gates.
const DOCUMENT_PREFIXES = ['docs/', '.agents/', '.claude/'];
// Changelog fragments (tools/publishing/fold-changes.mjs): CHANGELOG entries.
const CHANGELOG_FRAGMENT =
  /^(?:(?:apps|examples|packages|services|tools)\/[^/]+\/)?changes\/[^/]+\.md$/u;

export function isDocumentationOnlyPath(path) {
  if (DOCUMENT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (CHANGELOG_FRAGMENT.test(path)) return true;
  const basename = path.slice(path.lastIndexOf('/') + 1).toUpperCase();
  return DOCUMENT_BASENAMES.has(basename);
}

export function requiresHeavyCi(paths) {
  // An empty diff is unexpected for a PR event. Fail open rather than silently
  // weakening the gate if GitHub's event SHAs or checkout behavior drift.
  return paths.length === 0 || paths.some((path) => !isDocumentationOnlyPath(path));
}

export function changedPathsBetween(base, head, cwd = process.cwd()) {
  const output = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`, '--'],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return output.split('\0').filter(Boolean);
}

/**
 * A push to main the merge queue already proved: the queue fast-forwards main to the candidate it
 * tested, so the push's SHA is that `merge_group` run's head (same SHA ⇒ same tree). Proof = a
 * `merge_group` run of this workflow at `sha` whose `CI gate` and static/build jobs succeeded and
 * whose node + browser lane jobs all succeeded, or all skipped (a docs-only candidate). Anything
 * else is no proof: the push runs the full gate.
 * @param {Array<{ id: number, event: string, head_sha: string, path: string }>} runs
 * @param {(id: number) => Promise<Array<{ name: string, conclusion: string | null }>>} jobsOf
 * @param {string} sha
 * @param {string} path workflow file of this run (`.github/workflows/ci.yml`)
 * @returns {Promise<{ run: number | null, why: string[] }>}
 */
export async function queueProof(runs, jobsOf, sha, path) {
  const why = [];
  for (const run of runs) {
    if (run.event !== 'merge_group' || run.head_sha !== sha || run.path !== path) continue;
    const jobs = await jobsOf(run.id);
    const of = (/** @type {string} */ name) =>
      jobs
        .filter((j) => j.name === name || j.name.startsWith(`${name} (`))
        .map((j) => j.conclusion);
    const all = (/** @type {string} */ name, /** @type {string} */ c) => {
      const cs = of(name);
      return cs.length > 0 && cs.every((x) => x === c);
    };
    const [light, heavy] = [QUEUE_PROOF_JOBS.light, QUEUE_PROOF_JOBS.heavy];
    const bad = [
      ...light.filter((name) => !all(name, 'success')),
      ...QUEUE_PROOF_JOBS.skipped.filter((name) => !all(name, 'skipped')),
    ];
    const ran = heavy.every((name) => all(name, 'success'));
    const docs = heavy.every((name) => all(name, 'skipped'));
    if (bad.length === 0 && (ran || docs)) return { run: run.id, why };
    why.push(
      `merge_group run ${run.id}: ${[...bad, ...(ran || docs ? [] : ['lanes neither all success nor all skipped'])].join(', ')}`,
    );
  }
  if (why.length === 0) why.push(`no merge_group run of ${path} at ${sha}`);
  return { run: null, why };
}

/**
 * GitHub REST reads for `queueProof`; any failure throws (the caller fails closed).
 * @param {{ apiUrl: string, repo: string, token: string }} o
 */
export function githubRuns({ apiUrl, repo, token }) {
  const get = async (/** @type {string} */ path) => {
    const res = await fetch(`${apiUrl}/repos/${repo}/${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  return {
    /** @param {string} sha */
    async runs(sha) {
      const r = await get(`actions/runs?event=merge_group&head_sha=${sha}&per_page=100`);
      if (r.total_count > r.workflow_runs.length) throw new Error('runs: page short of total');
      return r.workflow_runs;
    },
    /** @param {number} id latest attempt's jobs */
    async jobs(id) {
      const r = await get(`actions/runs/${id}/jobs?per_page=100`);
      if (r.total_count > r.jobs.length) throw new Error(`run ${id} jobs: page short of total`);
      return r.jobs;
    },
  };
}

function writeResult(code, paths, reason, proof = '') {
  process.stdout.write(`code=${code}\nproof=${proof}\n`);
  const detail = paths.length === 0 ? '' : ` paths=${JSON.stringify(paths)}`;
  process.stderr.write(`heavy CI ${code ? 'enabled' : 'skipped'}: ${reason}${detail}\n`);
}

function classify(base, head, what) {
  try {
    const paths = changedPathsBetween(base, head);
    const code = requiresHeavyCi(paths);
    writeResult(code, paths, code ? 'code-affecting or empty diff' : `documentation-only ${what}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeResult(true, [], `diff classification failed open (${message})`);
  }
}

async function main() {
  const [eventName, base, head] = process.argv.slice(2);
  if (eventName === 'pull_request') return classify(base, head, 'PR');
  // the candidate against the queue's base (its first parent): exactly what the PR adds to main
  if (eventName === 'merge_group') {
    if (!base || !head) return writeResult(true, [], 'merge_group without base/head: full gate');
    return classify(base, head, 'merge-queue candidate');
  }
  if (eventName === 'push') {
    const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_WORKFLOW_REF } = process.env;
    try {
      if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_TOKEN || !GITHUB_WORKFLOW_REF || !head)
        throw new Error('GITHUB_API_URL/REPOSITORY/TOKEN/WORKFLOW_REF or the SHA unset');
      // `owner/repo/.github/workflows/ci.yml@refs/heads/main` → `.github/workflows/ci.yml`
      const path = GITHUB_WORKFLOW_REF.slice(
        GITHUB_REPOSITORY.length + 1,
        GITHUB_WORKFLOW_REF.lastIndexOf('@'),
      );
      const api = githubRuns({
        apiUrl: GITHUB_API_URL,
        repo: GITHUB_REPOSITORY,
        token: GITHUB_TOKEN,
      });
      const proof = await queueProof(await api.runs(head), api.jobs, head, path);
      if (proof.run !== null)
        return writeResult(
          true,
          [],
          `tree proven by merge_group run ${proof.run}`,
          String(proof.run),
        );
      return writeResult(true, [], `push receives the full gate: ${proof.why.join('; ')}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return writeResult(true, [], `queue proof unreadable, full gate (${message})`);
    }
  }
  writeResult(true, [], `${eventName || 'unknown event'} receives the full gate`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
