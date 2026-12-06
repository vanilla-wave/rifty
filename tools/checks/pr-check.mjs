#!/usr/bin/env node
/**
 * Local static/build/unit/parity PR gate. Browser lanes run separately.
 * Tasks run sequentially — test:run and test:parity each saturate every core;
 * scheduled concurrently they time-fail each other. Any failure fails the gate.
 * Stages run cheapest first — static → build → test — and a red stage stops the
 * gate: later stages are listed as not run, never reported green. Every lane of
 * the red stage still runs, so one pass names all its reds.
 *
 * Lanes follow the diff: a documentation-only working tree (vs the origin/main
 * merge-base, CI's own classifier) skips the source lanes and names them;
 * `--all` forces the full gate; no merge-base → full gate (fail-open).
 * A red test:run reruns its failed files once in isolation and labels the
 * outcome (how many were vitest time-outs, host load): the gate's own worker
 * pool is the main contention (2026-09-03: 34.9 s in the full run vs 5.8 s
 * isolated under the same host load). A failure that reproduces in isolation
 * stays red; a pass on rerun is reported as such, never hidden. No JSON
 * report (vitest aborted before its summary) → no rerun.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDocumentationOnlyPath } from './ci-change-scope.mjs';

/** @typedef {{ name: string, command: string, args?: string[], stage?: string }} Task */
/** @typedef {{ name: string, code: number, output: string, durationMs: number, note?: string }} Result */

/** Lanes whose inputs are source, never docs. */
export const SOURCE_LANES = new Set([
  'typecheck',
  'build:libs',
  'build:playground',
  'check:es-floor',
  'check:third-party-notices',
  'check:arch',
  'test:run',
  'test:parity',
]);
export const TIMEOUT_RE = /Test timed out in \d+ms/u;

function runOne(/** @type {Task} */ task) {
  return new Promise((/** @type {(r: Result) => void} */ resolve) => {
    const started = Date.now();
    const child = spawn(task.command, task.args ?? [], { env: process.env });
    let output = '';
    child.stdout.on('data', (d) => {
      output += d;
    });
    child.stderr.on('data', (d) => {
      output += d;
    });
    const done = (/** @type {number} */ code) =>
      resolve({ name: task.name, code, output, durationMs: Date.now() - started });
    child.on('error', (err) => {
      output += `\n${err.message}`;
      done(1);
    });
    child.on('close', (code) => done(code ?? 1));
  });
}

/**
 * Run tasks one at a time in declaration order. A failed task may be replaced by
 * `retry(result)` — a second Result (e.g. an isolated rerun) or null to keep the failure.
 * When the stage changes and a task so far failed, the rest is not run: `notRun` names it.
 * @param {Task[]} tasks
 * @param {{ onResult?: (r: Result) => void, retry?: (r: Result) => Promise<Result | null> }} [opts]
 * @returns {Promise<{ results: Result[], ok: boolean, notRun: string[] }>}
 */
export async function runChecks(tasks, { onResult, retry } = {}) {
  /** @type {Result[]} */
  const results = [];
  for (const [i, task] of tasks.entries()) {
    const red = results.some((r) => r.code !== 0);
    if (red && task.stage !== tasks[i - 1].stage) {
      return { results, ok: false, notRun: tasks.slice(i).map((t) => t.name) };
    }
    let result = await runOne(task);
    if (result.code !== 0 && retry) result = (await retry(result)) ?? result;
    results.push(result);
    onResult?.(result);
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

/**
 * Failed files of a vitest JSON report, each with the count of failed tests and how
 * many of them were vitest time-outs. Empty when the report is missing (aborted run).
 * @param {{ testResults?: { name: string, status: string, assertionResults?: { status: string, failureMessages?: string[] }[] }[] } | null | undefined} report
 * @returns {{ file: string, failed: number, timeouts: number }[]}
 */
export function failedFiles(report) {
  if (!report?.testResults) return [];
  const files = [];
  for (const tr of report.testResults) {
    if (tr.status !== 'failed') continue;
    const failed = (tr.assertionResults ?? []).filter((a) => a.status === 'failed');
    const timeouts = failed.filter((a) =>
      (a.failureMessages ?? []).some((m) => TIMEOUT_RE.test(m)),
    ).length;
    files.push({ file: tr.name, failed: failed.length, timeouts });
  }
  return files;
}

export function hostLoad() {
  return `load ${loadavg()
    .map((l) => l.toFixed(1))
    .join('/')} on ${cpus().length} cpus`;
}

// Playwright lanes are not here:
// they spin up browser workers + a vite dev server and, run alongside these,
// starve the timing-sensitive parity/stream checks. Run them separately:
// `pnpm test:e2e` and `pnpm test:browser-unit` (CI keeps its own e2e-chromium
// and browser-unit-chromium jobs).
// Stages, cheapest first (2026-11-29: static ≈ 45 s, build ≈ 160 s, test minutes).
// `static` lanes read no build output (fs-hook probe, 2026-11-29), bar
// check:lockfile-registry / check:internal-hosts reading the rebuilt vendor/lib-bundle.json
// (TypeScript lib text, no lock markers, no internal host). A lane that reads `dist`, packed files or the
// generated sw.js goes in `build`, after both builds.
/** @type {Record<string, string[]>} */
const STAGES = {
  static: [
    'lint',
    'typecheck',
    'check:parity-coverage',
    'check:e2e-coverage',
    // Generated artifacts must match their inventories.
    'check:compat-drift',
    'check:esbuild-runtime-drift',
    'check:eval-compiler-drift',
    'check:fetch-classes-drift',
    'check:url-legacy-drift',
    'check:node-encoding-drift',
    'check:node-blob-drift',
    'check:node-streams-drift',
    'check:node-events-drift',
    'check:node-primordials-drift',
    'check:primordials-only',
    'check:node-event-target-drift',
    'check:shadow-catalog-drift',
    'check:install-artifact-drift',
    'check:snapshot-artifact-drift',
    'check:publish-config-drift',
    'check:source-grep',
    'check:deferrals',
    'check:dir-owner',
    'check:file-size',
    'check:install-stamp-writers',
    'check:runtime-adapter-boundary',
    'check:lockfile-registry', // docs-only diffs too: PR #443 leaked a lock under docs/
    'check:internal-hosts', // docs-only diffs too: recorded runs and prose carry hosts (ADR-0583)
    'check:registry-snapshot', // replay snapshot packed, publishable; no age rule (ADR-0584)
    'refs:check',
  ],
  build: [
    'build:libs',
    'build:playground',
    'check:es-floor', // package and playground bundles
    'check:third-party-notices', // packed files of build:libs
    'check:esbuild-legacy-retirement', // packages/*/dist workers
    'check:arch', // these three also read sw.js
    'check:sync-sha256-cores',
    'backlog:check',
  ],
  test: ['test:run', 'test:parity'],
};

/** @type {Task[]} */
export const TASKS = Object.entries(STAGES).flatMap(([stage, names]) =>
  names.map((name) => ({ name, command: 'pnpm', args: ['run', name], stage })),
);

async function main() {
  const cwd = process.cwd();
  const base = mergeBase(cwd);
  const paths = workingTreePaths(cwd, base);
  const all = process.argv.includes('--all');
  const diffClass = all ? 'full' : classifyDiff(paths);
  const tasks = all
    ? selectTasks(TASKS, 'full')
    : scopeTasks(selectTasks(TASKS, diffClass), paths, base);
  const reportPath = join(mkdtempSync(join(tmpdir(), 'rifty-pr-check-')), 'test-run.json');
  for (const t of tasks) {
    if (t.name === 'test:run')
      t.args = [
        ...(t.args ?? []),
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${reportPath}`,
      ];
  }
  const skipped = TASKS.filter((t) => !tasks.includes(t)).map((t) => t.name);
  console.log(
    `pr:check — ${tasks.length} checks, sequential, static → build → test (a red stage stops the gate); ${hostLoad()}`,
  );
  if (diffClass === 'docs-only') {
    console.log(`  docs-only diff (${paths?.length ?? 0} paths): skipping ${skipped.join(', ')}`);
  } else if (all) {
    console.log('  --all: full gate');
  } else if (paths === null) {
    console.log('  no origin/main merge-base: full gate');
  } else {
    const parity = tasks.some((t) => t.name === 'test:parity');
    console.log(
      `  diff-scoped (${paths.length} paths since ${base.slice(0, 12)}): test:run --changed (tests importing the changed files); test:parity ${parity ? 'inputs changed' : 'skipped — no runtime source or case changed'}; --all forces the full gate (CI runs it on every non-docs PR push)`,
    );
  }
  console.log('');
  const { results, ok, notRun } = await runChecks(tasks, {
    onResult: (r) => {
      const mark = r.code === 0 ? '✓' : '✗';
      console.log(
        `  ${mark} ${r.name} (${(r.durationMs / 1000).toFixed(1)}s)${r.note ? ` — ${r.note}` : ''}`,
      );
    },
    retry: async (r) => {
      if (r.name !== 'test:run') return null;
      /** @type {ReturnType<typeof JSON.parse> | null} */
      let report = null;
      try {
        report = JSON.parse(readFileSync(reportPath, 'utf8'));
      } catch {
        console.log('  … test:run: no JSON report — vitest aborted before its summary; no rerun');
        return null;
      }
      const failed = failedFiles(report);
      if (failed.length === 0) return null;
      const files = failed.map((f) =>
        f.file.startsWith(`${cwd}/`) ? f.file.slice(cwd.length + 1) : f.file,
      );
      const timeouts = failed.reduce((n, f) => n + f.timeouts, 0);
      const tests = failed.reduce((n, f) => n + f.failed, 0);
      const load = hostLoad();
      console.log(
        `  … test:run: ${files.length} file(s) failed (${tests} tests, ${timeouts} vitest time-outs; ${load}); isolated rerun: ${files.join(', ')}`,
      );
      const rerun = await runOne({
        name: 'test:run',
        command: 'pnpm',
        args: ['run', 'test:run', ...files],
      });
      if (rerun.code !== 0) {
        return {
          ...rerun,
          output: `${r.output}\n\n--- isolated rerun (still failing) ---\n${rerun.output}`,
        };
      }
      return {
        ...rerun,
        durationMs: r.durationMs + rerun.durationMs,
        note: `${files.length} file(s) passed on isolated rerun (${tests} failures, ${timeouts} vitest time-outs; ${load})`,
      };
    },
  });
  const failed = results.filter((r) => r.code !== 0);
  for (const r of failed) {
    console.log(`\n${'─'.repeat(60)}\n✗ ${r.name}\n${'─'.repeat(60)}\n${r.output.trimEnd()}`);
  }
  const scope =
    diffClass === 'docs-only'
      ? ` (docs-only: ${results.length}/${results.length}; skipped ${skipped.join(', ')})`
      : '';
  const stopped =
    notRun.length > 0 ? `; not run (an earlier stage is red): ${notRun.join(', ')}` : '';
  console.log(
    `\n${ok ? `✓ pr:check passed${scope}` : `✗ pr:check failed (${failed.length}/${results.length}): ${failed.map((r) => r.name).join(', ')}${stopped}`}`,
  );
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
