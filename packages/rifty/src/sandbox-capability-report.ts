import type { RuntimeOptions } from '@riftydev/runtime-js';

export type SandboxCapabilityFeature =
  | { readonly feature: string; readonly status: 'working' }
  | {
      readonly feature: string;
      readonly status: 'degraded';
      readonly warning: string;
      readonly value?: number;
    }
  | {
      readonly feature: string;
      readonly status: 'throwing';
      readonly error: { readonly name: 'NotImplementedError'; readonly feature: string };
    };

export interface SandboxCapabilityReport {
  readonly schemaVersion: 1;
  readonly tier: 'shared-memory-free';
  readonly features: readonly SandboxCapabilityFeature[];
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
      if ('value' in descriptor) freezeDeep(descriptor.value);
    }
    Object.freeze(value);
  }
  return value;
}

const TOOLCHAIN_CAPABILITY_REPORT = freezeDeep({
  schemaVersion: 1,
  tier: 'shared-memory-free',
  features: [
    { feature: 'fs', status: 'working' },
    { feature: 'npm.install', status: 'working' },
    { feature: 'node_modules.bin', status: 'working' },
    { feature: 'child_process.spawn.stdio', status: 'working' },
    {
      feature: 'child_process.spawn',
      status: 'working',
    },
    {
      feature: 'worker_threads.Worker',
      status: 'throwing',
      error: { name: 'NotImplementedError', feature: 'worker_threads.Worker' },
    },
    {
      feature: 'os.parallelism',
      status: 'degraded',
      warning: 'reports one CPU; host parallelism is not exposed',
      value: 1,
    },
    {
      feature: 'child_process.execSync',
      status: 'throwing',
      error: { name: 'NotImplementedError', feature: 'child_process.execSync' },
    },
    {
      feature: 'toolchain.threaded-wasm',
      status: 'throwing',
      error: { name: 'NotImplementedError', feature: 'worker_threads.Worker' },
    },
    { feature: 'toolchain.dev-hmr', status: 'working' },
  ],
} satisfies SandboxCapabilityReport);

export function buildToolchainCapabilityReport(
  hasChildBridge: boolean,
  vmEngine: NonNullable<RuntimeOptions['vmEngine']>,
): SandboxCapabilityReport {
  return freezeDeep({
    ...TOOLCHAIN_CAPABILITY_REPORT,
    features: [
      ...TOOLCHAIN_CAPABILITY_REPORT.features.map((feature) =>
        feature.feature.startsWith('child_process.spawn') && !hasChildBridge
          ? {
              feature: feature.feature,
              status: 'throwing' as const,
              error: {
                name: 'NotImplementedError' as const,
                feature: 'child_process.spawn.service-worker',
              },
            }
          : feature,
      ),
      vmEngine === 'quickjs'
        ? { feature: 'node:vm', status: 'working' as const }
        : {
            feature: 'node:vm',
            status: 'degraded' as const,
            warning:
              "rewrite engine: direct eval can reach the host, host globals are visible, and cross-realm instanceof differs; select vmEngine: 'quickjs' for a real realm",
          },
    ],
  });
}
