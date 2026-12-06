import { configDefaults, defineWorkspace } from 'vitest/config';
import { registryLaneEnv } from './tools/registry/src/lane-env.ts';

// Every vitest lane (workers and children inherit it) names its `/npm-registry` mode (ADR-0586):
// live until the Node lanes' native package-manager tests install from committed locks.
registryLaneEnv('live');

// The 3.6 MB generated compiler chunk (ADR-0381) is plain ESM: import it natively, as the browser
// does (0.13 s locally), not through vite-node's transform (1.5 s locally, paid inside the first
// test that preloads it: #600, 5 s timeout hit on a CI VM).
const server = {
  deps: { external: [/\/runtime-js\/src\/module-loader\/generated\/typescript-browser\.js$/] },
};

export default defineWorkspace([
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
      testTimeout: 60_000,
    },
  },
  {
    test: {
      name: 'conformance',
      server,
      include: ['tests/conformance/**/*.test.ts'],
      environment: 'node',
    },
  },
  {
    test: {
      name: 'integration',
      server,
      include: ['tests/integration/**/*.test.ts'],
      environment: 'node',
    },
  },
  {
    test: {
      name: 'parity',
      include: ['tools/node-parity-runner/cases/**/*.test.ts'],
      environment: 'node',
    },
  },
]);
