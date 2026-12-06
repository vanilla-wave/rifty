// Vitest reporter added by run-vitest-shard.mjs (`--reporter`, no config edits): writes
// $RIFTY_TEST_IDS_OUT = { files: [{ file, project, tests, seconds }] }, one entry per test file the
// run reported (a file that failed to import included). `seconds` = the file's own worker time
// (prepare + environment + setup + collect + tests), the weight the shard plan balances.
import { writeFileSync } from 'node:fs';

/** Test cases under a task, skipped/todo included (they are listed and reported, not lost). */
function countTests(task) {
  if (task.type === 'test' || task.type === 'custom') return 1;
  return (task.tasks ?? []).reduce((n, t) => n + countTests(t), 0);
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
    }));
    writeFileSync(out, `${JSON.stringify({ files: rows })}\n`);
  }
}
