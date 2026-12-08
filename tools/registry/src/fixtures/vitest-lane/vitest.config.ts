import { defineConfig } from 'vitest/config';
import root from '../../../../../vitest.config.ts';

// vitest-lane-reporter.fault.test.ts fixture lane: the repo's own reporters (and lane env, set by
// importing the root config), one file at a time (attribution by file); `*.check.ts`, never picked
// up by the repo's own vitest. Not the root's `projects`: those are the repo's, not this lane's.
export default defineConfig({
  test: {
    name: 'fixture',
    include: ['**/*.check.ts'],
    fileParallelism: false,
    reporters: root.test?.reporters,
  },
});
