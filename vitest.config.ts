import { defineConfig } from 'vitest/config';
import DurationSequencer from './tools/ci/vitest-duration-sequencer.ts';

// Global options only; projects live in vitest.workspace.ts. Vitest 2 runs every project in
// one fork pool sized by the root `maxWorkers` (a project's own pool size is not read).
// Local runs share the host with other worktrees' runs: cap the pool. CI keeps vitest's
// default (cpus − 1) on its own runner.
const LOCAL_MAX_WORKERS = 4;

// File start order: isolate-host's longest first (the sequencer says why); vitest 2 reads the
// sequencer from the root config only.
const sequence = { sequencer: DurationSequencer };

export default defineConfig({
  test: process.env.CI ? { sequence } : { sequence, maxWorkers: LOCAL_MAX_WORKERS, minWorkers: 1 },
});
