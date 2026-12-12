#!/usr/bin/env node
/**
 * PR gate over one lane list (STAGES), cheapest first: static → build → test.
 * CI's lint-and-typecheck and build jobs run the static and build stages from this list
 * (`--stage`), so the local and CI lists cannot drift.
 *
 *   (default)     static stage, whole repo: lint, typecheck, cheap checks; reads no
 *                 build output. `--pre-push` = the same, run by `.githooks/pre-push`.
 *   --stage <s>   one stage, whole input.
 *   --full        every stage, lanes follow the diff since the origin/main merge-base:
 *                 a docs-only tree skips the source lanes, test:run takes the tests
 *                 related to the changed files, test:parity runs only when its inputs
 *                 changed; no merge-base → whole input (fail-open).
 *   --all         every stage, whole input.
 *
 * Static lanes run 4 at a time: none times anything (2026-12-06, 20 cpus: 47 s vs 80 s
 * one at a time). A static stage holds a machine-wide slot (`static-slot.mjs`): K pushes at once
 * wait for a slot instead of swapping. Build and test lanes run one at a time: test:run and test:parity
 * each take every core they get. A red stage runs to its end, then stops the gate:
 * later stages are listed as not run, never green. A red lane stays red: no rerun.
 */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isDocumentationOnlyPath } from './ci-change-scope.mjs';
import { acquireSlot } from './static-slot.mjs';

/** @typedef {{ name: string, command: string, args?: string[], stage?: string }} Task */
/** @typedef {{ name: string, stage?: string, code: number, output: string, durationMs: number }} Result */

/** Lanes whose inputs are source, never docs. */
export const SOURCE_LANES = new Set([
  'typecheck',
  'build:libs',
  'build:playground',
  'check:es-floor',
  'check:worker-runtime-dedup',
  'check:third-party-notices',
  'check:arch',
  'zlib-wasm:rebuild',
  'test:run',
  'test:parity',
]);

/** Lanes of a stage that may run at once; absent → 1. */
export const PARALLEL = { static: 4 };

/**
 * `env` without the git vars that locate a repo (`git rev-parse --local-env-vars`: GIT_DIR, set
 * for a hook in a linked worktree or submodule, …): a lane running git in another directory acts
 * on that directory, never on this repo. `-c` config (GIT_CONFIG_PARAMETERS/COUNT) locates
 * nothing and stays (`-c safe.directory`). The gate's own git calls keep all. No git → unchanged.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function laneEnv(env = process.env) {
  let local = [];
  try {
    local = execFileSync('git', ['rev-parse', '--local-env-vars'], {
      cwd: '/',
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .filter((k) => !/^GIT_CONFIG_(PARAMETERS|COUNT)$/u.test(k));
  } catch {}
  return Object.fromEntries(Object.entries(env).filter(([k]) => !local.includes(k)));
}

function runOne(/** @type {Task} */ task, /** @type {NodeJS.ProcessEnv} */ env) {
  return new Promise((/** @type {(r: Result) => void} */ resolve) => {
    const started = Date.now();
    const child = spawn(task.command, task.args ?? [], { env });
    let output = '';
    child.stdout.on('data', (d) => {
      output += d;
    });
    child.stderr.on('data', (d) => {
      output += d;
    });
    const done = (/** @type {number} */ code) =>
      resolve({
        name: task.name,
        stage: task.stage,
        code,
        output,
        durationMs: Date.now() - started,
      });
    child.on('error', (err) => {
      output += `\n${err.message}`;
      done(1);
    });
    child.on('close', (code) => done(code ?? 1));
  });
}

/**
 * Run tasks stage by stage (a stage = consecutive tasks with one `stage`), up to
 * `parallel[stage]` of a stage at once (default 1); results in declaration order,
 * `onResult` as each finishes. After a stage with a red, the rest is not run: `notRun`.
 * `hold[stage]` is taken before the stage's first lane and released after its last.
 * @param {Task[]} tasks
 * @param {{ onResult?: (r: Result) => void, parallel?: Record<string, number>, hold?: Record<string, () => Promise<() => void>> }} [opts]
 * @returns {Promise<{ results: Result[], ok: boolean, notRun: string[] }>}
 */
export async function runChecks(tasks, { onResult, parallel = {}, hold = {} } = {}) {
  /** @type {Task[][]} */
  const stages = [];
  for (const [i, task] of tasks.entries()) {
    if (i === 0 || task.stage !== tasks[i - 1].stage) stages.push([]);
    stages[stages.length - 1].push(task);
  }
  const env = laneEnv();
  /** @type {Result[]} */
  const results = [];
  for (const [i, stage] of stages.entries()) {
    if (results.some((r) => r.code !== 0)) {
      return { results, ok: false, notRun: stages.slice(i).flatMap((s) => s.map((t) => t.name)) };
    }
    /** @type {Result[]} */
    const out = [];
    let next = 0;
    const lane = async () => {
      while (next < stage.length) {
        const j = next++;
        out[j] = await runOne(stage[j], env);
        onResult?.(out[j]);
      }
    };
    const width = Math.min(parallel[stage[0].stage ?? ''] ?? 1, stage.length);
    const release = await hold[stage[0].stage ?? '']?.();
    try {
      await Promise.all(Array.from({ length: width }, lane));
    } finally {
      release?.();
    }
    results.push(...out);
  }
  return { results, ok: results.every((r) => r.code === 0), notRun: [] };
}

/** 'docs-only' when every changed path is documentation; 'full' otherwise or for an empty/unknown diff. */
export function classifyDiff(/** @type {string[] | null} */ paths) {
  return paths && paths.length > 0 && paths.every(isDocumentationOnlyPath) ? 'docs-only' : 'full';
}

/** @param {Task[]} tasks @param {'docs-only' | 'full'} diffClass */
export function selectTasks(tasks, diffClass) {
  return diffClass === 'docs-only' ? tasks.filter((t) => !SOURCE_LANES.has(t.name)) : tasks;
}

/** Paths that feed the parity runner: runtime sources and the cases themselves. */
const PARITY_INPUT_RE = /^(packages\/|tools\/node-parity-runner\/)/u;

/**
 * Narrow the test lanes to what the diff since `base` can affect (PR-6): `test:run` covers the
 * tests related to the changed files (`vitest --changed`), `test:parity` runs only when a
 * runtime source or a case changed. Every other lane keeps its full input. Unknown diff → full.
 * @param {Task[]} tasks @param {string[] | null} paths @param {string | null} base
 */
export function scopeTasks(tasks, paths, base) {
  if (!paths || !base) return tasks;
  const parityTouched = paths.some((p) => PARITY_INPUT_RE.test(p));
  /** @type {Task[]} */
  const scoped = [];
  for (const t of tasks) {
    if (t.name === 'test:run') scoped.push({ ...t, args: [...(t.args ?? []), '--changed', base] });
    else if (t.name === 'test:parity') {
      if (parityTouched) scoped.push(t);
    } else scoped.push(t);
  }
  return scoped;
}

/** origin/main merge-base of HEAD; null when unknown. */
export function mergeBase(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], {
      cwd,
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

/** Changed paths of the working tree (tracked + untracked) vs the origin/main merge-base; null when unknown. */
export function workingTreePaths(cwd = process.cwd(), base = mergeBase(cwd)) {
  if (base === null) return null;
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  try {
    const tracked = git('diff', '--name-only', '--no-renames', '-z', base, '--')
      .split('\0')
      .filter(Boolean);
    const untracked = git('ls-files', '--others', '--exclude-standard', '-z')
      .split('\0')
      .filter(Boolean);
    return [...new Set([...tracked, ...untracked])];
  } catch {
    return null;
  }
}

function hostLoad() {
  return `load ${loadavg()
    .map((l) => l.toFixed(1))
    .join('/')} on ${cpus().length} cpus`;
}

/** @typedef {{ localRef: string, localSha: string, commit: string | null, known: boolean }} PushedRef */

/**
 * What the pre-push gate does with a push: run the static stage, refuse, or pass
 * (nothing to judge). A delete (all-zero local sha) and a commit the remote already
 * has (`known`: reachable from its tracking refs, e.g. a release tag at a CI-green
 * SHA) bring no new code. The stage reads the working tree, so it speaks for new
 * code only when that is the checked-out HEAD commit and the tree holds nothing
 * else (`dirty`: `git status --porcelain`, untracked files included).
 * @param {PushedRef[]} refs @param {string} head @param {string} dirty
 * @returns {{ run: boolean, refusal: string | null }}
 */
export function prePushVerdict(refs, head, dirty) {
  const fresh = refs.filter((r) => !/^0+$/u.test(r.localSha) && !r.known);
  const other = fresh.filter((r) => r.commit !== head);
  if (other.length > 0) {
    return {
      run: false,
      refusal: `pushes new commits other than the checked-out HEAD (${other.map((r) => r.localRef).join(', ')}); check it out and push from there`,
    };
  }
  if (fresh.length > 0 && dirty !== '') {
    return {
      run: false,
      refusal: `the working tree differs from HEAD; commit or remove:\n${dirty.trimEnd()}`,
    };
  }
  return { run: fresh.length > 0, refusal: null };
}

/**
 * Pre-push stdin lines `<local ref> <local sha> <remote ref> <remote sha>`: each sha's
 * commit (null: names none) and whether `remote`'s tracking refs already reach it.
 */
function pushedRefs(
  /** @type {string} */ stdin,
  /** @type {string} */ remote,
  cwd = process.cwd(),
) {
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  return stdin
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((line) => {
      const [localRef, localSha] = line.split(' ');
      let commit = null;
      try {
        commit = git('rev-parse', '--verify', '--quiet', `${localSha}^{commit}`);
      } catch {}
      const known =
        commit !== null &&
        git('rev-list', '-n', '1', commit, '--not', `--remotes=${remote}`) === '';
      return { localRef, localSha, commit, known };
    });
}

// Playwright lanes are not here:
// they spin up browser workers + a vite dev server and, run alongside these,
// starve the timing-sensitive parity/stream checks. Run them separately:
// `pnpm test:e2e` and `pnpm test:browser-unit` (CI keeps its own e2e-chromium
// and browser-unit-chromium jobs).
// `static` lanes read no build output (fs-hook probe 2026-11-29; a fresh worktree
// without a build is green, 2026-12-06), bar check:lockfile-registry /
// check:internal-hosts reading the rebuilt vendor/lib-bundle.json
// (TypeScript lib text, no lock markers, no internal host). A lane that reads `dist`, packed files or the
// generated sw.js goes in `build`, after both builds.
/** @type {Record<string, string[]>} */
export const STAGES = {
  static: [
    // longest first: run side by side, the stage lasts as long as its last-started long lane
    'typecheck',
    'check:internal-hosts', // docs-only diffs too: recorded runs and prose carry hosts (ADR-0583)
    'check:lockfile-registry', // docs-only diffs too: PR #443 leaked a lock under docs/
    'lint',
    'check:parity-coverage',
    'check:e2e-coverage',
    // Generated artifacts must match their inventories.
    'check:compat-drift',
    'test:docs-contract', // source↔compat/ADR honesty guards; docs-only diffs too
    'check:esbuild-runtime-drift',
    'check:eval-compiler-drift',
    'check:fetch-classes-drift',
    'check:url-legacy-drift',
    'check:node-path-drift',
    'check:zlib-wasm-drift',
    'check:node-encoding-drift',
    'check:node-blob-drift',
    'check:node-url-drift',
    'check:ada-wasm-drift', // ADR-0590: no toolchain; `ada-wasm:rebuild` reproduces the bytes
    'check:node-streams-drift',
    'check:node-events-drift',
    'check:node-primordials-drift',
    'check:node-comparisons-drift',
    'check:primordials-only',
    'check:node-event-target-drift',
    'check:node-transferable-drift',
    'check:shadow-catalog-drift',
    'check:install-artifact-drift',
    'check:snapshot-artifact-drift',
    'check:publish-config-drift',
    'check:source-grep',
    'check:test-oracles',
    'check:deferrals',
    'check:dir-owner',
    'check:file-size',
    'check:install-stamp-writers',
    'check:runtime-adapter-boundary', // ADR-0308
    'refs:check',
  ],
  build: [
    'build:libs', // publish build stays green (ADR-0070)
    'build:playground',
    'check:es-floor', // package and playground bundles (ADR-0469)
    'check:worker-runtime-dedup', // one runtime module copy per guest realm across shipped artifacts
    'check:third-party-notices', // packed files of build:libs
    'check:esbuild-legacy-retirement', // packages/*/dist workers
    'check:arch', // D-002; these three also read sw.js
    'check:sync-sha256-cores',
    'backlog:check',
    'zlib-wasm:rebuild', // ADR-0573: the pinned toolchain rebuilds the committed zlib.wasm bytes
  ],
  test: ['test:run', 'test:parity'],
};

/** @type {Task[]} */
export const TASKS = Object.entries(STAGES).flatMap(([stage, names]) =>
  names.map((name) => ({ name, command: 'pnpm', args: ['run', name], stage })),
);

/**
 * The lanes a run takes and how it reads. `paths`/`base` (the diff) matter only to `--full`.
 * @param {{ stage?: string, full?: boolean, all?: boolean, 'pre-push'?: boolean }} flags
 * @param {string[] | null} [paths] @param {string | null} [base]
 * @returns {{ tasks: Task[], scope: string }}
 */
export function planTasks(flags, paths = null, base = null) {
  const modes = ['stage', 'full', 'all', 'pre-push'].filter(
    (k) => flags[/** @type {keyof typeof flags} */ (k)] !== undefined,
  );
  if (modes.length > 1) throw new Error(`pr:check: pick one of --${modes.join(', --')}`);
  const stage = flags.stage ?? 'static';
  if (flags.all) return { tasks: TASKS, scope: 'every stage, whole input' };
  if (flags.full) {
    const diffClass = classifyDiff(paths);
    const tasks = scopeTasks(selectTasks(TASKS, diffClass), paths, base);
    if (paths === null || base === null)
      return { tasks, scope: 'every stage; no origin/main merge-base: whole input' };
    const skipped = TASKS.filter((t) => !tasks.some((s) => s.name === t.name)).map((t) => t.name);
    return {
      tasks,
      scope: `every stage, diff-scoped (${paths.length} paths since ${base.slice(0, 12)}, ${diffClass}): test:run --changed${skipped.length > 0 ? `; skipped ${skipped.join(', ')}` : ''}`,
    };
  }
  if (!(stage in STAGES)) {
    throw new Error(`pr:check: unknown stage '${stage}' (${Object.keys(STAGES).join(', ')})`);
  }
  return { tasks: TASKS.filter((t) => t.stage === stage), scope: `${stage} stage, whole input` };
}

async function main() {
  const cwd = process.cwd();
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true, // pre-push: <remote name> <url>
    options: {
      stage: { type: 'string' },
      full: { type: 'boolean' },
      all: { type: 'boolean' },
      'pre-push': { type: 'boolean' },
    },
  });
  // pre-push: the tree the lanes judge must be the pushed HEAD, checked again once the slot is
  // taken (a wait can last minutes while the session commits on).
  let judge = (/** @type {string} */ _when) => {};
  if (flags['pre-push']) {
    const refs = pushedRefs(readFileSync(0, 'utf8'), positionals[0] ?? 'origin', cwd);
    judge = (when) => {
      const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
      const dirty = execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
      const { run, refusal } = prePushVerdict(refs, head, dirty);
      if (refusal !== null) {
        console.log(`✗ pre-push: the static stage cannot judge this push${when}: ${refusal}`);
        process.exit(1);
      }
      if (!run) process.exit(0); // deletes, or commits the remote already has
    };
    judge('');
  }
  const base = flags.full ? mergeBase(cwd) : null;
  const { tasks, scope } = planTasks(flags, flags.full ? workingTreePaths(cwd, base) : null, base);
  console.log(`pr:check — ${tasks.length} checks: ${scope}; ${hostLoad()}\n`);
  const { results, ok, notRun } = await runChecks(tasks, {
    parallel: PARALLEL,
    hold: {
      static: async () => {
        // Test fixtures only: their pushes must not queue with (or block) this machine's real ones.
        const prefix = process.env.RIFTY_PR_CHECK_SLOT_PREFIX;
        const { release } = await acquireSlot(prefix ? { prefix } : {});
        judge(' (checked again after taking a stage slot)');
        return release;
      },
    },
    onResult: (r) => {
      console.log(`  ${r.code === 0 ? '✓' : '✗'} ${r.name} (${(r.durationMs / 1000).toFixed(1)}s)`);
    },
  });
  const failed = results.filter((r) => r.code !== 0);
  for (const r of failed) {
    console.log(`\n${'─'.repeat(60)}\n✗ ${r.name}\n${'─'.repeat(60)}\n${r.output.trimEnd()}`);
  }
  // CI: one step runs a whole stage, so name each red lane where a red step name showed.
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const r of failed) {
      console.log(
        `::error::pr:check ${r.stage} stage: ${r.name} is red (its output is in this step log)`,
      );
    }
  }
  const stopped =
    notRun.length > 0 ? `; not run (an earlier stage is red): ${notRun.join(', ')}` : '';
  console.log(
    `\n${ok ? `✓ pr:check passed (${results.length})` : `✗ pr:check failed (${failed.length}/${results.length}): ${failed.map((r) => r.name).join(', ')}${stopped}`}`,
  );
  if (ok && !flags.full && !flags.all) {
    console.log(
      '  heavier lanes: --full (diff-scoped build + tests + parity); CI at HEAD runs them all',
    );
  }
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
