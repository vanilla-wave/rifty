import { defineConfig } from 'vitest/config';

// Global options only; projects live in vitest.workspace.ts. Vitest 2 runs every project in
// one fork pool sized by the root `maxWorkers` (a project's own pool size is not read).
// Local runs share the host with other worktrees' runs: cap the pool. CI keeps vitest's
// default (cpus − 1) on its own runner.
const LOCAL_MAX_WORKERS = 4;

export default defineConfig({
  test: process.env.CI ? {} : { maxWorkers: LOCAL_MAX_WORKERS, minWorkers: 1 },
});
