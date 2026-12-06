import { defineConfig, mergeConfig } from 'vitest/config';
import root from '../../../../../vitest.config.ts';

// vitest-lane-reporter.fault.test.ts fixture lane: the repo's own reporters, one file at a time
// (attribution by file); `*.check.ts`, never picked up by the repo's own vitest.
export default mergeConfig(
  root,
  defineConfig({
    test: { name: 'fixture', include: ['**/*.check.ts'], fileParallelism: false },
  }),
);
