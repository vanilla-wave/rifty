/**
 * Vitest counterpart of lane-reporter.ts (ADR-0586): every refusal in the lane's log fails the run,
 * also one a test caught and survived, naming the key and the test files running when it was
 * logged; an upstream failure prints as an outage. CLI `--reporter` replaces config reporters:
 * vitest.config.ts and run-vitest-shard.mjs both name it.
 */
import { rmSync } from 'node:fs';
import { relative } from 'node:path';
import { printRegistryEvents, readEvents } from './lane-reporter.ts';

/** The slice of vitest's File task this reporter reads. */
interface FileLike {
  readonly filepath: string;
  readonly setupDuration?: number;
  readonly collectDuration?: number;
  readonly result?: { readonly startTime?: number; readonly duration?: number };
}

/** Did `file` run (setup files and import through afterAll) at epoch ms `at`? */
function ranAt(file: FileLike, at: number): boolean {
  const start = file.result?.startTime;
  if (start === undefined) return false;
  const imported = start - (file.setupDuration ?? 0) - (file.collectDuration ?? 0);
  return at >= imported && at <= start + (file.result?.duration ?? 0);
}

export default class RegistryVitestLaneReporter {
  private root = process.cwd();

  onInit(ctx: { config: { root: string } }): void {
    this.root = ctx.config.root;
  }

  onFinished(files: readonly FileLike[] = []): void {
    const log = process.env.RIFTY_REGISTRY_REFUSALS;
    const attributed = readEvents(log).map((event) => ({
      event,
      tests: files.filter((f) => ranAt(f, event.at)).map((f) => relative(this.root, f.filepath)),
    }));
    if (log !== undefined) rmSync(log, { force: true });
    if (printRegistryEvents(attributed)) process.exitCode = 1;
  }
}
