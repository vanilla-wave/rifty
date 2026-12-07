import { defineConfig } from 'vitest/config';

// run-vitest-shard.test.ts fixture lane: `*.check.ts`, never picked up by the repo's own vitest.
export default defineConfig({
  test: {
    name: 'fixture',
    include: ['**/*.check.ts'],
    environment: 'node',
    setupFiles: ['../../vitest-loop-gap.ts'],
    globalSetup: process.env.FIXTURE_EXIT_BEFORE_REPORT ? ['./exit-before-report.mjs'] : [],
  },
});
