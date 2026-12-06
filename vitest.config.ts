import { defineConfig } from 'vitest/config';
import { REGISTRY_VITEST_REPORTER } from './tools/registry/src/lane-env.ts';

// Global options only; projects live in vitest.workspace.ts. Vitest 2 runs every project in
// one fork pool sized by the root `maxWorkers` (a project's own pool size is not read).
// Local runs share the host with other worktrees' runs: cap the pool. CI keeps vitest's
// default (cpus − 1) on its own runner.
const LOCAL_MAX_WORKERS = 4;

export default defineConfig({
  test: {
    // Registry lock lanes (ADR-0586): a refusal fails the run, by file. vitest's own defaults kept
    // (it adds github-actions only with no reporters configured).
    reporters: [
      'default',
      ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []),
      REGISTRY_VITEST_REPORTER,
    ],
    ...(process.env.CI ? {} : { maxWorkers: LOCAL_MAX_WORKERS, minWorkers: 1 }),
  },
});
