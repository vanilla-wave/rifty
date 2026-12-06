import { configDefaults, defineWorkspace } from 'vitest/config';
import { nativeRegistryGuard } from './tools/registry/src/playwright-lane.ts';

export default defineWorkspace([
  'apps/playground/vitest.config.ts',
  'apps/landing/vitest.config.ts',
  {
    test: {
      name: 'unit',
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
      // Replay lane (packed-consumer): a native package manager without `--registry` fails loudly (ADR-0584).
      env: nativeRegistryGuard(),
    },
  },
  {
    test: {
      name: 'conformance',
      include: ['tests/conformance/**/*.test.ts'],
      environment: 'node',
    },
  },
  {
    test: {
      name: 'integration',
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
