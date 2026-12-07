// Vitest reporter added by run-vitest-shard.mjs (`--reporter`, no config edits): writes
// $RIFTY_TEST_IDS_OUT = { files: [{ file, project, tests, seconds, hooks, loopGap }] }, one entry per test
// file the run reported (a file that failed to import included). `seconds` = the file's own worker
// time (prepare + environment + setup + collect + tests), the weight the shard plan balances.
// `hooks` = each suite's beforeAll/afterAll seconds ≥ HOOK_FLOOR: vitest ≥ 3.2 fails a hook that
// settles past its bound, and a row's own time (beforeEach/afterEach included) does not show them.
// `loopGap` = the file's longest event-loop gap in its worker, seconds (vitest-loop-gap.ts; absent
// when the file never reached its afterAll).
import { writeFileSync } from 'node:fs';

/** Test cases under a task, skipped/todo included (they are listed and reported, not lost). */
function countTests(task) {
  if (task.type === 'test' || task.type === 'custom') return 1;
  return (task.tasks ?? []).reduce((n, t) => n + countTests(t), 0);
}

const HOOK_FLOOR = 0.05;

/**
 * beforeAll / afterAll of every suite (the file included), from the worker's own clock: the
 * suite's start to its first child's start, its last child's end to its own end.
 */
function suiteHooks(suite, path = []) {
  const children = (suite.tasks ?? []).filter((t) => typeof t.result?.startTime === 'number');
  const out = [];
  const start = suite.result?.startTime;
  const duration = suite.result?.duration;
  if (typeof start === 'number' && typeof duration === 'number' && children.length > 0) {
    const first = Math.min(...children.map((t) => t.result.startTime));
    const last = Math.max(...children.map((t) => t.result.startTime + (t.result.duration ?? 0)));
    const beforeAll = Math.max(0, first - start) / 1000;
    const afterAll = Math.max(0, start + duration - last) / 1000;
    if (beforeAll >= HOOK_FLOOR || afterAll >= HOOK_FLOOR) {
      const round = (n) => Math.round(n * 1000) / 1000;
      out.push({ suite: path.join(' > '), beforeAll: round(beforeAll), afterAll: round(afterAll) });
    }
  }
  for (const child of suite.tasks ?? []) {
    if (child.type === 'suite') out.push(...suiteHooks(child, [...path, child.name]));
  }
  return out;
}

export default class VitestIdsReporter {
  onFinished(files = []) {
    const out = process.env.RIFTY_TEST_IDS_OUT;
    if (!out) throw new Error('vitest-ids-reporter: RIFTY_TEST_IDS_OUT is not set');
    const ms = (f) =>
      (f.prepareDuration ?? 0) +
      (f.environmentLoad ?? 0) +
      (f.setupDuration ?? 0) +
      (f.collectDuration ?? 0) +
      (f.result?.duration ?? 0);
    const rows = files.map((f) => ({
      file: f.filepath,
      project: f.projectName ?? '',
      tests: countTests(f),
      seconds: ms(f) / 1000,
      hooks: suiteHooks(f),
      loopGap: f.meta?.loopGapSeconds,
    }));
    writeFileSync(out, `${JSON.stringify({ files: rows })}\n`);
  }
}
