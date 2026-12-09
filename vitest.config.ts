import { configDefaults, defineConfig } from 'vitest/config';
import DurationSequencer from './tools/ci/vitest-duration-sequencer.ts';
import { REGISTRY_VITEST_REPORTER, registryLaneEnv } from './tools/registry/src/lane-env.ts';

// Every vitest lane (workers and children inherit it) names its `/npm-registry` mode (ADR-0586).
// Tier: node tests call the installer without one — its no-COI legacy policy.
registryLaneEnv('lock', { tier: 'no-coi' });

// Registry lock lanes (ADR-0586): a refusal fails the run, by file. vitest's own defaults kept
// (it adds github-actions only with no reporters configured).
const reporters = [
  'default',
  ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []),
  REGISTRY_VITEST_REPORTER,
];

// The 3.6 MB generated compiler chunk (ADR-0381) is plain ESM: Node's native import (0.13 s
// locally), not vite-node's transform (1.5 s locally, paid inside the first test that preloads
// it: #600, 5 s timeout hit on a CI VM).
const server = {
  deps: { external: [/\/runtime-js\/src\/module-loader\/generated\/typescript-browser\.js$/] },
};

// `maxWorkers` and `sequence.sequencer` are root-only (vitest's `NonProjectOptions` /
// `ProjectConfig`): one pool and one start order for every project.
// Local runs share the host with other worktrees' runs: cap the pool. CI keeps vitest's default
// (cpus − 1) on its own runner.
const LOCAL_MAX_WORKERS = 4;

// Every project: a macrotask turn before and after every row, and the file's longest event-loop gap
// into the test-ids artifact (the file says why).
const LOOP_GAP = 'tools/ci/vitest-loop-gap.ts';

// File start order: isolate-host's longest first (the sequencer says why).
const sequence = { sequencer: DurationSequencer };

const projects = [
  'apps/playground/vitest.config.ts',
  'apps/landing/vitest.config.ts',
  {
    test: {
      name: 'unit',
      server,
      include: [
        'packages/*/src/**/*.test.ts',
        'packages/*/tests/**/*.test.ts',
        'services/*/src/**/*.test.ts',
        'services/*/tests/**/*.test.ts',
        'tools/*/src/**/*.test.ts',
        'tools/checks/**/*.test.ts',
        'tools/ci/**/*.test.ts',
      ],
      exclude: [...configDefaults.exclude, 'packages/isolate-host/**', 'packages/isolate-guest/**'],
      environment: 'node',
      // Byte arrays compared by bytes, not Vitest's per-element walk (the file says why).
      setupFiles: [LOOP_GAP, 'tools/ci/vitest-byte-equality.ts'],
    },
  },
  {
    // ADR-0557: real child processes + isolated-vm over the built packages.
    test: {
      name: 'isolate-host',
      include: [
        'packages/isolate-host/tests/**/*.test.ts',
        'packages/isolate-guest/tests/**/*.test.ts',
      ],
      globalSetup: ['packages/isolate-host/tests/global-setup.ts'],
      environment: 'node',
      setupFiles: [LOOP_GAP],
      testTimeout: 60_000,
    },
  },
  {
    test: {
      name: 'conformance',
      server,
      include: ['tests/conformance/**/*.test.ts'],
      environment: 'node',
      // Byte arrays compared by bytes, not Vitest's per-element walk (the file says why).
      setupFiles: [LOOP_GAP, 'tools/ci/vitest-byte-equality.ts'],
    },
  },
  {
    test: {
      name: 'integration',
      server,
      include: ['tests/integration/**/*.test.ts'],
      environment: 'node',
      // Byte arrays compared by bytes, not Vitest's per-element walk (the file says why).
      setupFiles: [LOOP_GAP, 'tools/ci/vitest-byte-equality.ts'],
      exclude: [...configDefaults.exclude, 'tests/integration/pr-check.test.ts'],
    },
  },
  {
    // Loads the whole host (real `git push`es, each a static stage of many lanes): CI runs it
    // alone after the pool (`ci.yml` run shard 1), not beside timing-sensitive files. In the
    // pool, the Rollup companion contract file beside it took 34.9–39.7 s on EPYC 7763 vs
    // 27.3–28.7 s without (CI logs 2026-12-06/07, 13 + 9 jobs).
    test: {
      name: 'host-load',
      include: ['tests/integration/pr-check.test.ts'],
      environment: 'node',
      // Byte arrays compared by bytes, not Vitest's per-element walk (the file says why).
      setupFiles: [LOOP_GAP, 'tools/ci/vitest-byte-equality.ts'],
    },
  },
  {
    test: {
      name: 'parity',
      include: ['tools/node-parity-runner/cases/**/*.test.ts'],
      environment: 'node',
      setupFiles: [LOOP_GAP],
    },
  },
];

export default defineConfig({
  test: process.env.CI
    ? { sequence, projects, reporters }
    : { sequence, projects, reporters, maxWorkers: LOCAL_MAX_WORKERS, minWorkers: 1 },
});
