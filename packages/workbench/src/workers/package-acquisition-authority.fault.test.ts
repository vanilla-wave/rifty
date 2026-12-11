import {
  type SpawnWorkerSpec,
  type WorkerProcessHandle,
  globalProcessManager,
} from '@riftydev/kernel';
import type { InstallResult } from '@riftydev/npm-client';
import {
  attestBuiltinShadowSubstitution,
  planAppliedShadowSubstitutions,
  planShadowSubstitutionsFromLockfile,
} from '@riftydev/npm-client/internal';
import type { CommandContext } from '@riftydev/shell';
import { MemoryVfs } from '@riftydev/vfs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installArtifactIdentity } from '../glue/install-artifact-identity.ts';
import {
  type InstallStampAuthority,
  createInstallStampAuthority,
} from '../glue/install-stamp-authority.ts';
import { installStampPath } from '../glue/install-stamp.ts';
import { createOwnerChildBinExecutor } from './owner-child-bin-executor.ts';
import {
  type NodeChildHandle,
  createOwnerChildNodeExecutor,
  createOwnerExecSyncRunner,
} from './owner-child-node-executor.ts';
import {
  type AcquisitionObservation,
  type PackageAcquisitionAdapter,
  PackageAcquisitionError,
  type PackageAcquisitionProject,
  createPackageAcquisitionAuthority,
} from './package-acquisition-authority.ts';

const ROOT = '/projects/app';
const PACKAGE_JSON = '{"name":"app","dependencies":{"vite":"^5.4.0"}}\n';
const PROJECT: PackageAcquisitionProject = {
  projectId: 'app',
  root: ROOT,
  slug: 'app',
  identity: installArtifactIdentity,
};
const EMPTY_SHADOW_PLAN = planShadowSubstitutionsFromLockfile({
  lockfileVersion: 3,
  packages: {},
});

function packageInstall(result: InstallResult, packageJsonText: string | null) {
  return { result, shadowPlan: EMPTY_SHADOW_PLAN, packageJsonText };
}

async function vfsHarness(): Promise<MemoryVfs> {
  const vfs = new MemoryVfs();
  await vfs.mkdir(ROOT, { recursive: true });
  await vfs.writeFile(`${ROOT}/package.json`, PACKAGE_JSON);
  return vfs;
}

async function seedTree(vfs: MemoryVfs): Promise<void> {
  await vfs.mkdir(`${ROOT}/node_modules/vite`, { recursive: true });
  await vfs.writeFile(`${ROOT}/node_modules/vite/package.json`, '{}\n');
}

async function trustTree(vfs: MemoryVfs, stamps: InstallStampAuthority): Promise<void> {
  await seedTree(vfs);
  const claim = await stamps.demote(PROJECT);
  await stamps.promote(
    { ...PROJECT, packageJsonText: PACKAGE_JSON },
    { epoch: claim.epoch, packages: 1 },
  );
}

function result(): InstallResult {
  return {
    packages: [{ name: 'vite', version: '5.4.21', dependencies: {}, files: {} }],
    lockfile: {
      name: 'app',
      version: '0.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {},
    },
    conflicts: [],
    provenance: {
      resolution: 'metadata',
      packages: [{ name: 'vite', version: '5.4.21', transport: 'registry' }],
      eddyFallback: { reason: 'eddy bundle corrupt' },
    },
  };
}

function adapterWith(overrides: Partial<PackageAcquisitionAdapter>): PackageAcquisitionAdapter {
  return {
    readPackageLock: async () => ({ lockfileVersion: 3, packages: {} }),
    planSnapshotRestore: async () => ({ status: 'rejected', reason: 'unavailable' }),
    install: async () => {
      throw new Error('unexpected install');
    },
    reset: async () => {},
    switchProject: async () => {},
    ...overrides,
  };
}

async function flushMicrotasks(turns = 32): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

const NODE_WORKER_RUNTIME_ENV = {
  RIFTY_KERNEL_WORKER_URL: 'blob:kernel-url',
  RIFTY_NODE_ENTRY_WORKER_URL: 'blob:node-entry-url',
  RIFTY_SQLITE_WASM_URL: 'blob:sqlite-wasm',
};

function esbuildShadowPlan() {
  return planAppliedShadowSubstitutions([
    attestBuiltinShadowSubstitution({
      trigger: { name: 'esbuild', requestedRange: '^0.28.0', version: '0.28.0' },
      acquisition: {
        kind: 'registry',
        name: 'esbuild-wasm',
        version: '0.28.0',
        resolved: 'https://registry.test/esbuild-wasm-0.28.0.tgz',
        integrity: `sha512-${btoa(String.fromCharCode(...new Uint8Array(64)))}`,
      },
      installPath: 'node_modules/esbuild',
    }),
  ]);
}

function boundaryWorkerHandle() {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  const handle = {
    kind: 'worker' as const,
    stdout: () => ({ on: () => {} }),
    stderr: () => ({ on: () => {} }),
    stdin: () => ({
      write: (_chunk: Uint8Array, cb: (error?: Error | null) => void) => cb(null),
      end: () => {},
      once: () => {},
      removeListener: () => {},
    }),
    on: (ev: string, cb: (...args: unknown[]) => void) => {
      const list = listeners[ev] ?? [];
      listeners[ev] = list;
      list.push(cb);
    },
    off: (ev: string, cb: (...args: unknown[]) => void) => {
      listeners[ev] = (listeners[ev] ?? []).filter((listener) => listener !== cb);
    },
    onListeningControl: () => {},
    send: () => {},
    resize: () => {},
    kill: () => {
      for (const cb of listeners.exit ?? []) cb(null, 'SIGTERM');
      return true;
    },
  };
  return {
    handle,
    emitExit: (code = 0) => {
      for (const cb of listeners.exit ?? []) cb(code, null);
    },
  };
}

function commandContext(): CommandContext {
  return {
    cwd: ROOT,
    env: {},
    stdout: { write: () => {} },
    stderr: { write: () => {} },
    signal: undefined,
  } as unknown as CommandContext;
}

describe('package-acquisition authority faults', () => {
  afterEach(() => vi.restoreAllMocks());
  it('aborts a queued terminal waiter before the FIFO head releases', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    let enterHead!: () => void;
    const headEntered = new Promise<void>((resolve) => {
      enterHead = resolve;
    });
    let unblockHead!: () => void;
    const headGate = new Promise<void>((resolve) => {
      unblockHead = resolve;
    });
    let installCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      adapter: adapterWith({
        install: async () => {
          installCalls += 1;
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });
    const head = authority.dispatch({
      type: 'guarded-mutation',
      resolveTransitions: () => [],
      mutate: async () => {
        enterHead();
        await headGate;
      },
    });
    await headEntered;

    const controller = new AbortController();
    const sink = { write: (_chunk: string | Uint8Array): void => {} };
    const context: CommandContext = {
      cwd: ROOT,
      env: {},
      stdout: sink,
      stderr: sink,
      signal: controller.signal,
    };
    const queued = authority.dispatch({
      type: 'terminal-install',
      project: PROJECT,
      argv: [],
      context,
    });
    const settlement = queued.then(
      () => ({ status: 'resolved' as const }),
      (reason: unknown) => ({ status: 'rejected' as const, reason }),
    );
    const closeReason = new Error('PTY closed while npm waited for package FIFO');
    controller.abort(closeReason);
    let quiesced = false;
    const quiescence = authority.quiesce().then(() => {
      quiesced = true;
    });

    const beforeHeadRelease = await Promise.race([
      settlement,
      new Promise<{ readonly status: 'pending' }>((resolve) =>
        setTimeout(() => resolve({ status: 'pending' }), 20),
      ),
    ]);
    expect(quiesced).toBe(false);
    unblockHead();
    await head;
    await quiescence;
    await settlement;

    expect(beforeHeadRelease).toEqual({ status: 'rejected', reason: closeReason });
    expect(installCalls).toBe(0);
    await expect(stamps.check({ root: ROOT, slug: PROJECT.slug })).resolves.toMatchObject({
      status: 'trusted',
    });
  });

  it('forwards durability proof to demote before an existing tree can be mutated', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    const durabilityFailure = new Error('OPFS flush failed');
    let installCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: {
        flush: async () => {
          throw durabilityFailure;
        },
      },
      adapter: adapterWith({
        install: async () => {
          installCalls += 1;
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    let caught: unknown;
    try {
      await authority.dispatch({
        type: 'terminal-install',
        project: PROJECT,
        argv: ['vite'],
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PackageAcquisitionError);
    expect((caught as PackageAcquisitionError).cause).toMatchObject({
      code: 'INSTALL_STAMP_DEMOTE_UNPROVEN',
      cause: durabilityFailure,
    });
    expect(installCalls).toBe(0);
  });

  it('fences nested install bytes when an outer guard cannot be demoted durably', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    const nestedRoot = `${ROOT}/node_modules/nested`;
    const nestedProject: PackageAcquisitionProject = {
      projectId: 'nested',
      root: nestedRoot,
      slug: 'nested',
      identity: installArtifactIdentity,
    };
    await vfs.mkdir(nestedRoot, { recursive: true });
    await vfs.writeFile(`${nestedRoot}/package.json`, '{"name":"nested"}\n');
    const durabilityFailure = new Error('outer guard flush failed');
    let installCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: {
        flush: async () => {
          throw durabilityFailure;
        },
      },
      adapter: adapterWith({
        install: async () => {
          installCalls += 1;
          return packageInstall(result(), '{"name":"nested"}\n');
        },
      }),
    });

    await expect(
      authority.dispatch({
        type: 'terminal-install',
        project: nestedProject,
        guardProjects: () => [PROJECT],
        argv: [],
      }),
    ).rejects.toMatchObject({
      code: 'PACKAGE_ACQUISITION_FAILED',
      failure: 'claim',
      cause: { cause: durabilityFailure },
    });
    expect(installCalls).toBe(0);
    await expect(vfs.exists(`${nestedRoot}/node_modules`)).resolves.toBe(false);
  });

  it('applies no bytes when the second target in a guarded mutation cannot be revoked', async () => {
    const vfs = await vfsHarness();
    const otherRoot = '/projects/other';
    const otherProject: PackageAcquisitionProject = {
      projectId: 'other',
      root: otherRoot,
      slug: 'other',
      identity: installArtifactIdentity,
    };
    await vfs.mkdir(`${otherRoot}/node_modules/pkg`, { recursive: true });
    await vfs.writeFile(`${otherRoot}/package.json`, PACKAGE_JSON);
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    const otherClaim = await stamps.demote(otherProject);
    await stamps.promote(
      { ...otherProject, packageJsonText: PACKAGE_JSON },
      { epoch: otherClaim.epoch, packages: 1 },
    );
    let flushCalls = 0;
    let mutationCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: {
        flush: async () => {
          flushCalls += 1;
          return flushCalls === 2
            ? {
                failures: [
                  {
                    path: installStampPath(otherRoot),
                    op: 'rm' as const,
                    message: 'QuotaExceededError',
                  },
                ],
                total: 1,
              }
            : { failures: [], total: 0 };
        },
      },
      adapter: adapterWith({}),
    });

    await expect(
      authority.dispatch({
        type: 'guarded-mutation',
        resolveTransitions: () => [
          { mode: 'revoke' as const, root: ROOT },
          { mode: 'revoke' as const, root: otherRoot },
        ],
        mutate: async () => {
          mutationCalls += 1;
          await vfs.writeFile('/projects/mutated', 'must-not-land');
        },
      }),
    ).rejects.toMatchObject({ code: 'INSTALL_STAMP_REVOKE_UNPROVEN' });
    expect(flushCalls).toBe(2);
    expect(mutationCalls).toBe(0);
    await expect(vfs.exists('/projects/mutated')).resolves.toBe(false);
  });

  it('returns terminal provenance after linking but holds same-root work and readiness until promotion settles', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    let releaseFlush!: () => void;
    const flushGate = new Promise<void>((resolve) => {
      releaseFlush = resolve;
    });
    let markPromotionStarted!: () => void;
    const promotionStarted = new Promise<void>((resolve) => {
      markPromotionStarted = resolve;
    });
    let flushCalls = 0;
    let installCalls = 0;
    const observations: AcquisitionObservation[] = [];
    const authority = createPackageAcquisitionAuthority({
      stamps,
      observe: (event) => observations.push(event),
      stampTransition: {
        flush: async () => {
          flushCalls += 1;
          if (flushCalls === 1) {
            markPromotionStarted();
            await flushGate;
          }
          return {
            failures: [
              {
                path: `${ROOT}/node_modules/vite/package.json`,
                op: 'write',
                message: 'QuotaExceededError',
              },
            ],
            total: 1,
          };
        },
      },
      adapter: adapterWith({
        install: async () => {
          installCalls += 1;
          await seedTree(vfs);
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    const install = authority.dispatch({
      type: 'terminal-install',
      project: PROJECT,
      argv: ['vite'],
    });
    const promptOutcome = await Promise.race([
      install,
      new Promise<'timed-out'>((resolve) => setTimeout(() => resolve('timed-out'), 20)),
    ]);
    expect(promptOutcome).toMatchObject({ outcome: 'installed' });
    await promotionStarted;
    await expect(stamps.check({ root: ROOT, slug: PROJECT.slug })).resolves.toMatchObject({
      status: 'pending',
    });

    let secondSettled = false;
    const second = authority
      .dispatch({
        type: 'terminal-install',
        project: PROJECT,
        argv: ['vite'],
      })
      .then((value) => {
        secondSettled = true;
        return value;
      });
    let childSettled = false;
    const child = authority.reserveChildAdmission(ROOT).then((reservation) => {
      childSettled = true;
      const snapshot = reservation.snapshot;
      reservation.commit();
      return snapshot;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(secondSettled).toBe(false);
    expect(childSettled).toBe(false);
    expect(installCalls).toBe(1);

    releaseFlush();
    await expect(install).resolves.toMatchObject({
      outcome: 'installed',
      packages: [{ name: 'vite', version: '5.4.21', transport: 'registry' }],
    });
    await expect(second).resolves.toMatchObject({ outcome: 'installed' });
    await expect(child).resolves.toMatchObject({ root: ROOT, runtimeBindings: [] });
    await authority.quiesce();
    expect(installCalls).toBe(2);
    await expect(stamps.check({ root: ROOT, slug: PROJECT.slug })).resolves.not.toMatchObject({
      status: 'trusted',
    });
    expect(observations).toContainEqual(
      expect.objectContaining({ type: 'promotion-refused', projectId: PROJECT.projectId }),
    );
  });

  it('forwards durability proof to reset revocation before reset mutates the tree', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    let resetCalls = 0;
    const durabilityFailure = new Error('OPFS flush failed');
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: {
        flush: async () => {
          throw durabilityFailure;
        },
      },
      adapter: adapterWith({
        reset: async () => {
          resetCalls += 1;
        },
      }),
    });

    await expect(
      authority.dispatch({ type: 'reset', target: { root: PROJECT.root } }),
    ).rejects.toMatchObject({
      code: 'INSTALL_STAMP_REVOKE_UNPROVEN',
      cause: durabilityFailure,
    });
    expect(resetCalls).toBe(0);
  });

  it('fault: a mutation admitted during readiness cannot be overwritten by stale publication', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    let releasePromotion!: () => void;
    const promotionGate = new Promise<void>((resolve) => {
      releasePromotion = resolve;
    });
    let markPromotionStarted!: () => void;
    const promotionStarted = new Promise<void>((resolve) => {
      markPromotionStarted = resolve;
    });
    let flushCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: {
        flush: async () => {
          flushCalls += 1;
          if (flushCalls === 1) {
            markPromotionStarted();
            await promotionGate;
          }
          return { failures: [], total: 0 };
        },
      },
      adapter: adapterWith({
        install: async () => {
          await seedTree(vfs);
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    const install = authority.dispatch({
      type: 'terminal-install',
      project: PROJECT,
      argv: ['vite'],
    });
    await promotionStarted;
    let resetMutated = false;
    const reset = authority.dispatch({
      type: 'reset',
      target: { root: PROJECT.root },
      prepare: async () => ({
        status: 'ready' as const,
        mutate: async () => {
          resetMutated = true;
          await vfs.rm(ROOT, { recursive: true, force: true });
          await vfs.mkdir(ROOT, { recursive: true });
          await vfs.writeFile(`${ROOT}/package.json`, PACKAGE_JSON);
          await vfs.writeFile(`${ROOT}/reset-marker`, 'reset');
        },
      }),
    });
    await Promise.resolve();
    expect(resetMutated).toBe(false);
    releasePromotion();
    await install;
    await reset;

    await expect(vfs.readFileText(`${ROOT}/reset-marker`)).resolves.toBe('reset');
    await expect(stamps.check({ root: ROOT, slug: PROJECT.slug })).resolves.not.toMatchObject({
      status: 'trusted',
    });
  });

  it('keeps a partially failed reset untrusted and preserves the exact mutation cause', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    const partialFailure = new Error('starter seed failed after package.json');

    await expect(
      createPackageAcquisitionAuthority({ stamps, adapter: adapterWith({}) }).dispatch({
        type: 'reset',
        target: { root: PROJECT.root },
        prepare: async () => ({
          status: 'ready' as const,
          mutate: async () => {
            await vfs.rm(ROOT, { recursive: true, force: true });
            await vfs.mkdir(ROOT, { recursive: true });
            await vfs.writeFile(`${ROOT}/package.json`, PACKAGE_JSON);
            throw partialFailure;
          },
        }),
      }),
    ).rejects.toBe(partialFailure);

    await expect(vfs.readFileText(`${ROOT}/package.json`)).resolves.toBe(PACKAGE_JSON);
    await expect(stamps.check({ root: ROOT, slug: PROJECT.slug })).resolves.not.toMatchObject({
      status: 'trusted',
    });
  });

  it('durably demotes before a package.json edit and never writes after an unproven demotion', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    await trustTree(vfs, stamps);
    const durabilityFailure = new Error('package.json demotion flush failed');
    let mutationCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps,
      stampTransition: { flush: async () => Promise.reject(durabilityFailure) },
      adapter: adapterWith({}),
    });

    await expect(
      authority.dispatch({
        type: 'package-json-edit',
        project: PROJECT,
        mutate: async () => {
          mutationCalls += 1;
          await vfs.writeFile(`${ROOT}/package.json`, '{"name":"edited"}\n');
        },
      }),
    ).rejects.toMatchObject({
      code: 'INSTALL_STAMP_DEMOTE_UNPROVEN',
      cause: durabilityFailure,
    });
    expect(mutationCalls).toBe(0);
    await expect(vfs.readFileText(`${ROOT}/package.json`)).resolves.toBe(PACKAGE_JSON);
  });

  it('does not fabricate node_modules or a stamp for an absent-tree package.json edit', async () => {
    const vfs = await vfsHarness();
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({}),
    });

    await authority.dispatch({
      type: 'package-json-edit',
      project: PROJECT,
      mutate: async () => {
        await vfs.writeFile(`${ROOT}/package.json`, '{"name":"edited"}\n');
      },
    });

    expect(await vfs.exists(`${ROOT}/node_modules`)).toBe(false);
    expect(await vfs.exists(`${ROOT}/node_modules/.rifty-install-stamp.json`)).toBe(false);
  });

  it.each([
    [
      'terminal noop',
      async () => ({
        status: 'noop' as const,
        packageJsonText: PACKAGE_JSON,
        shadowPlan: EMPTY_SHADOW_PLAN,
      }),
    ],
    [
      'installer failure',
      async () => {
        throw new Error('registry unavailable');
      },
    ],
  ])(
    'does not fabricate node_modules or a stamp after %s on an absent tree',
    async (_label, install) => {
      const vfs = await vfsHarness();
      const authority = createPackageAcquisitionAuthority({
        stamps: createInstallStampAuthority({ vfs }),
        adapter: adapterWith({ install }),
      });

      await authority
        .dispatch({ type: 'terminal-install', project: PROJECT, argv: [] })
        .catch(() => undefined);

      expect(await vfs.exists(`${ROOT}/node_modules`)).toBe(false);
      expect(await vfs.exists(`${ROOT}/node_modules/.rifty-install-stamp.json`)).toBe(false);
    },
  );

  it.each([
    [
      'package-json',
      {
        snapshotId: 'stale-vite',
        identity: installArtifactIdentity,
        packageJsonText: '{"name":"different"}\n',
      },
      'package-json-mismatch',
    ],
    [
      'install-artifact identity',
      {
        snapshotId: 'stale-vite',
        identity: `sha256:${'0'.repeat(64)}`,
        packageJsonText: PACKAGE_JSON,
      },
      'install-artifact-identity-mismatch',
    ],
  ] as const)(
    'records exact %s snapshot mismatch and falls through without restoring',
    async (_axis, snapshot, expectedReason) => {
      const vfs = await vfsHarness();
      const observations: AcquisitionObservation[] = [];
      let restoreCalls = 0;
      const authority = createPackageAcquisitionAuthority({
        stamps: createInstallStampAuthority({ vfs }),
        observe: (event) => observations.push(event),
        adapter: adapterWith({
          planSnapshotRestore: async () => {
            restoreCalls += 1;
            return {
              status: 'ready',
              packages: 1,
              shadowPlan: EMPTY_SHADOW_PLAN,
              apply: async () => {},
            };
          },
          install: async () => {
            await seedTree(vfs);
            return packageInstall(result(), PACKAGE_JSON);
          },
        }),
      });

      await expect(
        authority.dispatch({
          type: 'ensure',
          project: PROJECT,
          packageJsonText: PACKAGE_JSON,
          snapshot,
        }),
      ).resolves.toMatchObject({ outcome: 'installed' });
      expect(restoreCalls).toBe(0);
      expect(observations).toEqual([
        {
          type: 'snapshot-rejected',
          projectId: 'app',
          snapshotId: 'stale-vite',
          reason: expectedReason,
        },
      ]);
    },
  );

  it('re-prepares after a partial snapshot restore fails before falling through to install', async () => {
    const vfs = await vfsHarness();
    const partial = `${ROOT}/node_modules/partial-snapshot.txt`;
    let prepareCalls = 0;
    let partialSeenByInstall = true;
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({
        prepareEnsure: async () => {
          prepareCalls += 1;
          await vfs.rm(partial, { force: true });
        },
        planSnapshotRestore: async () => ({
          status: 'ready',
          packages: 1,
          shadowPlan: EMPTY_SHADOW_PLAN,
          apply: async () => {
            await vfs.mkdir(`${ROOT}/node_modules`, { recursive: true });
            await vfs.writeFile(partial, 'partial');
            throw new Error('quota');
          },
        }),
        install: async () => {
          partialSeenByInstall = await vfs.exists(partial);
          await seedTree(vfs);
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    await authority.dispatch({
      type: 'ensure',
      project: PROJECT,
      packageJsonText: PACKAGE_JSON,
      snapshot: {
        snapshotId: 'vite-v2',
        identity: installArtifactIdentity,
        packageJsonText: PACKAGE_JSON,
      },
    });

    expect(prepareCalls).toBe(2);
    expect(partialSeenByInstall).toBe(false);
  });

  it('cleans a partial snapshot-only restore before reporting snapshot unavailability', async () => {
    const vfs = await vfsHarness();
    const partial = `${ROOT}/node_modules/partial-snapshot.txt`;
    const phases: string[] = [];
    let installCalls = 0;
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({
        prepareEnsure: async (_command, execution) => {
          phases.push(execution.phase);
          await vfs.rm(`${ROOT}/node_modules`, { recursive: true, force: true });
        },
        planSnapshotRestore: async () => ({
          status: 'ready',
          packages: 1,
          shadowPlan: EMPTY_SHADOW_PLAN,
          apply: async () => {
            await vfs.mkdir(`${ROOT}/node_modules`, { recursive: true });
            await vfs.writeFile(partial, 'partial');
            throw new Error('quota');
          },
        }),
        install: async () => {
          installCalls += 1;
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    await expect(
      authority.dispatch({
        type: 'ensure',
        project: PROJECT,
        packageJsonText: PACKAGE_JSON,
        fallback: 'snapshot-only',
        snapshot: {
          snapshotId: 'vite-v2',
          identity: installArtifactIdentity,
          packageJsonText: PACKAGE_JSON,
        },
      }),
    ).rejects.toMatchObject({
      failure: 'snapshot-unavailable',
      snapshotFailures: [{ snapshotId: 'vite-v2', reason: 'snapshot-restore-failed: quota' }],
    });
    expect(phases).toEqual(['initial', 'snapshot-rejected']);
    expect(installCalls).toBe(0);
    await expect(vfs.exists(partial)).resolves.toBe(false);
    await expect(vfs.exists(`${ROOT}/node_modules`)).resolves.toBe(false);
  });

  it('records corrupt snapshot restore and falls through to the real installer', async () => {
    const vfs = await vfsHarness();
    const observations: AcquisitionObservation[] = [];
    const calls: string[] = [];
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      observe: (event) => observations.push(event),
      adapter: adapterWith({
        planSnapshotRestore: async () => {
          calls.push('snapshot');
          return { status: 'rejected', reason: 'archive checksum mismatch' };
        },
        install: async () => {
          calls.push('install');
          await seedTree(vfs);
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    await expect(
      authority.dispatch({
        type: 'ensure',
        project: PROJECT,
        packageJsonText: PACKAGE_JSON,
        snapshot: {
          snapshotId: 'corrupt-vite',
          identity: installArtifactIdentity,
          packageJsonText: PACKAGE_JSON,
        },
      }),
    ).resolves.toMatchObject({
      outcome: 'installed',
      eddyFallback: { reason: 'eddy bundle corrupt' },
    });
    expect(calls).toEqual(['snapshot', 'install']);
    expect(observations).toEqual([
      {
        type: 'snapshot-rejected',
        projectId: 'app',
        snapshotId: 'corrupt-vite',
        reason: 'archive checksum mismatch',
      },
    ]);
  });

  it('preserves snapshot rejection and the installer Eddy/registry cause chain', async () => {
    const vfs = await vfsHarness();
    const eddyCause = new Error('eddy timed out');
    const registryCause = new Error('registry returned 503');
    const installFailure = new Error('install failed', { cause: registryCause });
    Object.assign(installFailure, { eddyCause, registryCause });
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({
        planSnapshotRestore: async () => ({
          status: 'rejected',
          reason: 'snapshot JSON truncated',
        }),
        install: async () => {
          throw installFailure;
        },
      }),
    });

    let caught: unknown;
    try {
      await authority.dispatch({
        type: 'ensure',
        project: PROJECT,
        packageJsonText: PACKAGE_JSON,
        snapshot: {
          snapshotId: 'broken',
          identity: installArtifactIdentity,
          packageJsonText: PACKAGE_JSON,
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PackageAcquisitionError);
    const failure = caught as PackageAcquisitionError;
    expect(failure.cause).toBe(installFailure);
    expect(failure.snapshotFailures).toEqual([
      { snapshotId: 'broken', reason: 'snapshot JSON truncated' },
    ]);
    expect((failure.cause as Error & { eddyCause: Error }).eddyCause).toBe(eddyCause);
    expect((failure.cause as Error & { registryCause: Error }).registryCause).toBe(registryCause);
    expect((failure.cause as Error).cause).toBe(registryCause);
  });

  it('preserves the exact AggregateError from final registry failure', async () => {
    const vfs = await vfsHarness();
    const eddyCause = new Error('Eddy acquisition failed: post: resolver returned HTTP 404');
    const registryCause = new Error('registry returned HTTP 503');
    const finalFailure = new AggregateError(
      [eddyCause, registryCause],
      'npm install failed after Eddy fallback',
    );
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({
        install: async () => {
          throw finalFailure;
        },
      }),
    });

    let caught: unknown;
    try {
      await authority.dispatch({ type: 'terminal-install', project: PROJECT, argv: [] });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PackageAcquisitionError);
    expect((caught as PackageAcquisitionError).cause).toBe(finalFailure);
    expect([...(finalFailure.errors as unknown[])]).toEqual([eddyCause, registryCause]);
  });

  // Fault class: concurrent-same-key / observable-order (ADR-0602).
  // Mutant: bypass #queue in reserveChildAdmission (overall or for .bin paths only) ->
  // child resolves before install/reset settles.
  it.each([
    { label: 'script', targetPath: `${ROOT}/entry.cjs` },
    { label: '.bin', targetPath: `${ROOT}/node_modules/.bin/acorn` },
  ])(
    'waits behind an active install or reset on an unstamped tree ($label) and observes the settled state',
    async ({ targetPath }) => {
      const vfs = await vfsHarness();
      const stamps = createInstallStampAuthority({ vfs });
      const esbuildPlan = esbuildShadowPlan();
      let releaseInstall!: () => void;
      const installGate = new Promise<void>((resolve) => {
        releaseInstall = resolve;
      });
      let markInstallStarted!: () => void;
      const installStarted = new Promise<void>((resolve) => {
        markInstallStarted = resolve;
      });
      let releaseReset!: () => void;
      const resetGate = new Promise<void>((resolve) => {
        releaseReset = resolve;
      });
      let markResetStarted!: () => void;
      const resetStarted = new Promise<void>((resolve) => {
        markResetStarted = resolve;
      });
      const authority = createPackageAcquisitionAuthority({
        stamps,
        adapter: adapterWith({
          install: async () => {
            markInstallStarted();
            await installGate;
            await seedTree(vfs);
            return { result: result(), shadowPlan: esbuildPlan, packageJsonText: PACKAGE_JSON };
          },
          reset: async () => {
            markResetStarted();
            await resetGate;
            await vfs.rm(`${ROOT}/node_modules`, { recursive: true, force: true });
          },
        }),
      });

      const installing = authority.dispatch({
        type: 'terminal-install',
        project: PROJECT,
        argv: [],
      });
      await installStarted;
      let duringInstallSettled = false;
      const childDuringInstall = authority.reserveChildAdmission(targetPath).then((reservation) => {
        duringInstallSettled = true;
        const snapshot = reservation.snapshot;
        reservation.commit();
        return snapshot;
      });
      await flushMicrotasks();
      expect(duringInstallSettled).toBe(false);

      releaseInstall();
      await installing;
      await expect(childDuringInstall).resolves.toMatchObject({
        root: ROOT,
        runtimeBindings: [
          {
            adapterId: 'rifty.runtime-adapter.esbuild.v1',
            packagePath: `${ROOT}/node_modules/esbuild-wasm`,
          },
        ],
      });

      const resetting = authority.dispatch({ type: 'reset', target: { root: ROOT } });
      await resetStarted;
      let duringResetSettled = false;
      const childDuringReset = authority.reserveChildAdmission(targetPath).then((reservation) => {
        duringResetSettled = true;
        const snapshot = reservation.snapshot;
        reservation.commit();
        return snapshot;
      });
      await flushMicrotasks();
      expect(duringResetSettled).toBe(false);

      releaseReset();
      await resetting;
      await expect(childDuringReset).resolves.toMatchObject({ root: ROOT, runtimeBindings: [] });
    },
  );

  // Fault class: concurrent-same-key (ADR-0602).
  // Mutant: launcher X (node / .bin / execSync) skips await reserveAdmission(...) ->
  // worker spawns while install is active and misses settled runtimeBindings.
  it.each(['node', '.bin', 'execSync'] as const)(
    'launcher %s waits behind an active install via reserveAdmission and receives settled bindings',
    async (launcher) => {
      const vfs = await vfsHarness();
      const stamps = createInstallStampAuthority({ vfs });
      const esbuildPlan = esbuildShadowPlan();
      let releaseInstall!: () => void;
      const installGate = new Promise<void>((resolve) => {
        releaseInstall = resolve;
      });
      let markInstallStarted!: () => void;
      const installStarted = new Promise<void>((resolve) => {
        markInstallStarted = resolve;
      });
      const authority = createPackageAcquisitionAuthority({
        stamps,
        adapter: adapterWith({
          install: async () => {
            markInstallStarted();
            await installGate;
            await seedTree(vfs);
            return { result: result(), shadowPlan: esbuildPlan, packageJsonText: PACKAGE_JSON };
          },
        }),
      });

      const installing = authority.dispatch({
        type: 'terminal-install',
        project: PROJECT,
        argv: [],
      });
      await installStarted;

      const worker = boundaryWorkerHandle();
      let spawnedSpec: SpawnWorkerSpec | undefined;
      let spawnCount = 0;
      const reserve = (root: string) => authority.reserveChildAdmission(root);
      let launchPromise: Promise<unknown>;

      if (launcher === 'node') {
        const execNode = createOwnerChildNodeExecutor(
          'blob:node-entry-url',
          NODE_WORKER_RUNTIME_ENV,
          reserve,
          (spec) => {
            spawnCount += 1;
            spawnedSpec = spec;
            return worker.handle as unknown as NodeChildHandle;
          },
        );
        launchPromise = execNode(`${ROOT}/entry.cjs`, [], commandContext(), {
          sid: 'node-fifo-fault',
          onListening: () => {},
          onExit: () => {},
        });
      } else if (launcher === '.bin') {
        vi.spyOn(globalProcessManager, 'spawnWorker').mockImplementation((_name, spec) => {
          spawnCount += 1;
          spawnedSpec = spec;
          return worker.handle as unknown as WorkerProcessHandle;
        });
        const execBin = createOwnerChildBinExecutor(
          'blob:node-entry-url',
          NODE_WORKER_RUNTIME_ENV,
          reserve,
        );
        launchPromise = execBin(`${ROOT}/node_modules/.bin/acorn`, [], commandContext());
      } else {
        const runExecSync = createOwnerExecSyncRunner(
          'blob:node-entry-url',
          NODE_WORKER_RUNTIME_ENV,
          () => ({ remoteFsRoot: ROOT, publicRoot: '/' }),
          reserve,
          (spec) => {
            spawnCount += 1;
            spawnedSpec = spec;
            return {
              stdout: worker.handle.stdout(),
              stderr: worker.handle.stderr(),
              on: worker.handle.on,
              off: worker.handle.off,
              terminate: () => {
                worker.handle.kill();
              },
            };
          },
        );
        launchPromise = runExecSync({
          entryPath: '/entry.cjs',
          argv: ['rifty', '/entry.cjs'],
          env: {},
          cwd: '/',
        });
      }

      await flushMicrotasks();
      expect(spawnCount).toBe(0);

      releaseInstall();
      await installing;
      await vi.waitFor(() => expect(spawnCount).toBe(1));
      const expectedPackagePath =
        launcher === 'execSync'
          ? '/node_modules/esbuild-wasm'
          : `${ROOT}/node_modules/esbuild-wasm`;
      expect(spawnedSpec?.entry).toMatchObject({
        bootstrap: {
          payload: {
            launch: {
              runtimeBindings: [
                {
                  adapterId: 'rifty.runtime-adapter.esbuild.v1',
                  packagePath: expectedPackagePath,
                },
              ],
            },
          },
        },
      });

      worker.emitExit(0);
      await launchPromise;
      await authority.quiesce();
    },
  );

  // Fault class: concurrent-same-key (ADR-0602).
  // Mutant: skip FIFO hold in #runChildAdmission for unstamped/unknown roots -> install starts early.
  it('holds an install started while an unstamped or /tmp child reservation is active', async () => {
    const vfs = await vfsHarness();
    let installStarted = false;
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({
        install: async () => {
          installStarted = true;
          await seedTree(vfs);
          return packageInstall(result(), PACKAGE_JSON);
        },
      }),
    });

    const child = await authority.reserveChildAdmission('/tmp/ext-proj/entry.cjs');
    expect(child.snapshot).toMatchObject({
      root: '/tmp/ext-proj/entry.cjs',
      project: null,
      runtimeBindings: [],
    });
    const queuedInstall = authority.dispatch({
      type: 'terminal-install',
      project: PROJECT,
      argv: [],
    });
    await flushMicrotasks();
    expect(installStarted).toBe(false);

    child.commit();
    await queuedInstall;
    expect(installStarted).toBe(true);
  });

  // Fault class: provenance-lie / corrupt-input (ADR-0602).
  // Mutant: remove stamp-trust check in #resolveTrustedTree (or catch in readTrustedPackageTree) ->
  // forged shadow-traced lock attaches runtimeBindings on untrusted tree or malformed lock throws.
  it.each([
    'unstamped',
    'saved-absent',
    'saved-pending',
    'saved-foreign',
    'saved-incompatible',
    'malformed-lock',
  ] as const)('never attaches shadow runtimeBindings or throws on %s lockfile', async (mode) => {
    const vfs = await vfsHarness();
    await seedTree(vfs);
    const stamps = createInstallStampAuthority({ vfs });
    const sri = `sha512-${btoa(String.fromCharCode(...new Uint8Array(64)))}`;
    const resolved = 'https://registry.test/esbuild-wasm-0.28.0.tgz';
    const applied = attestBuiltinShadowSubstitution({
      trigger: { name: 'esbuild', requestedRange: '^0.28.0', version: '0.28.0' },
      installPath: 'node_modules/esbuild',
      acquisition: {
        kind: 'registry',
        name: 'esbuild-wasm',
        version: '0.28.0',
        resolved,
        integrity: sri,
      },
    });
    const forgedLock = {
      name: 'app',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { version: '1.0.0' },
        'node_modules/esbuild-wasm': { version: '0.28.0', resolved, integrity: sri },
        'node_modules/esbuild': { version: '0.28.0', riftyShadowRecipe: applied.substitutionId },
      },
      rifty: {
        shadowSubstitutions: {
          protocol: 'rifty.shadow-substitutions/v2',
          applied: [
            {
              ...applied,
              acquisition: {
                ...applied.acquisition,
                dependencies: {},
                optionalDependencies: {},
                peerDependencies: {},
                bundleDependencies: [],
                bundled: [],
              },
              materialization: {
                ...applied.materialization,
                bin: { esbuild: 'bin/esbuild' },
              },
            },
          ],
        },
      },
    };
    // Prove the forged lockfile itself WOULD produce a binding if parsed without a trusted stamp.
    const parsedForged = planShadowSubstitutionsFromLockfile(forgedLock);
    expect(parsedForged.bindings).toEqual([
      { adapterId: 'rifty.runtime-adapter.esbuild.v1', packagePath: 'node_modules/esbuild-wasm' },
    ]);

    if (mode === 'saved-pending') {
      await stamps.demote(PROJECT);
    } else if (mode === 'saved-foreign') {
      const foreignClaim = await stamps.demote({ root: ROOT, slug: 'foreign-slug' });
      await stamps.promote(
        { root: ROOT, slug: 'foreign-slug', packageJsonText: PACKAGE_JSON },
        { epoch: foreignClaim.epoch, packages: 1 },
      );
    } else if (mode === 'saved-incompatible') {
      const claim = await stamps.demote(PROJECT);
      await stamps.promote(
        { ...PROJECT, packageJsonText: PACKAGE_JSON },
        { epoch: claim.epoch, packages: 1 },
      );
      const raw = JSON.parse(await vfs.readFileText(installStampPath(ROOT))) as Record<
        string,
        unknown
      >;
      await vfs.writeFile(
        installStampPath(ROOT),
        JSON.stringify({ ...raw, installArtifactIdentity: `sha256:${'f'.repeat(64)}` }),
      );
    } else if (mode === 'malformed-lock') {
      await trustTree(vfs, stamps);
    }

    const authority = createPackageAcquisitionAuthority({
      stamps,
      adapter: adapterWith({
        readPackageLock: async () => {
          if (mode === 'malformed-lock') throw new SyntaxError('Unexpected token in JSON');
          return forgedLock;
        },
      }),
    });
    await authority.dispatch({
      type: 'prepare-first-materialization',
      register: () => ({ manifestChanged: false }),
      from: null,
      to: PROJECT,
      packageJsonText: PACKAGE_JSON,
      materialization: { kind: 'install' },
      ...(mode === 'unstamped' ? {} : { snapshotAdmission: { mode: 'saved' as const } }),
    });

    const reservation = await authority.reserveChildAdmission(`${ROOT}/entry.cjs`);
    expect(reservation.snapshot.runtimeBindings).toEqual([]);
    reservation.commit();

    // Control: once the exact same project has a trusted stamp + valid traced lock, bindings attach.
    if (mode === 'saved-absent') {
      await trustTree(vfs, stamps);
      const trusted = await authority.reserveChildAdmission(`${ROOT}/entry.cjs`);
      expect(trusted.snapshot.runtimeBindings).toEqual([
        {
          adapterId: 'rifty.runtime-adapter.esbuild.v1',
          packagePath: `${ROOT}/node_modules/esbuild-wasm`,
        },
      ]);
      trusted.commit();
    }
  });

  // Fault class: concurrent-same-key (ADR-0602).
  // Mutant: bypass FIFO for unknown/new roots -> second concurrent launch resolves while first holds reservation.
  it('serializes two launches racing the first admission of a new root', async () => {
    const vfs = await vfsHarness();
    const authority = createPackageAcquisitionAuthority({
      stamps: createInstallStampAuthority({ vfs }),
      adapter: adapterWith({}),
    });

    const firstPromise = authority.reserveChildAdmission('/tmp/new-root/a.cjs');
    let secondSettled = false;
    const secondPromise = authority.reserveChildAdmission('/tmp/new-root/b.cjs').then((res) => {
      secondSettled = true;
      return res;
    });

    const first = await firstPromise;
    expect(first.snapshot).toMatchObject({
      root: '/tmp/new-root/a.cjs',
      project: null,
      runtimeBindings: [],
    });
    await flushMicrotasks();
    expect(secondSettled).toBe(false);

    first.commit();
    const second = await secondPromise;
    expect(secondSettled).toBe(true);
    expect(second.snapshot).toMatchObject({
      root: '/tmp/new-root/b.cjs',
      project: null,
      runtimeBindings: [],
    });
    second.commit();
  });

  // Fault class: storage-error / queue-liveness (ADR-0602).
  // Mutant: hang or omit return after entry.reject(error) when #captureChildAdmission throws ->
  // FIFO stalls permanently and the next launch never proceeds.
  it('rejects a launch on a storage read error during capture without wedging the FIFO', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    const authority = createPackageAcquisitionAuthority({
      stamps,
      adapter: adapterWith({}),
    });
    await authority.dispatch({
      type: 'prepare-first-materialization',
      register: () => ({ manifestChanged: false }),
      from: null,
      to: PROJECT,
      packageJsonText: PACKAGE_JSON,
      materialization: { kind: 'install' },
      snapshotAdmission: { mode: 'saved' },
    });

    const stampPath = installStampPath(ROOT);
    const storeFailure = new Error('OPFS read failed while checking install stamp');
    const originalExists = vfs.exists.bind(vfs);
    let failOnce = true;
    vi.spyOn(vfs, 'exists').mockImplementation(async (path: string) => {
      if (failOnce && path === stampPath) {
        failOnce = false;
        throw storeFailure;
      }
      return originalExists(path);
    });

    const failedAdmission = authority.reserveChildAdmission(`${ROOT}/entry.cjs`);
    const nextAdmission = authority.reserveChildAdmission(`${ROOT}/next.cjs`);

    await expect(failedAdmission).rejects.toBe(storeFailure);

    const recovered = await nextAdmission;
    expect(recovered.snapshot).toMatchObject({ root: ROOT, runtimeBindings: [] });
    recovered.commit();
    await authority.quiesce();
  });

  // Fault class: observable-order (ADR-0602).
  // Mutant: enqueue with #queue.unshift instead of #queue.push in reserveChildAdmission ->
  // child cuts ahead of a queued-but-not-yet-active install and observes stale state.
  it('preserves strict FIFO order across three queued operations behind an active head', async () => {
    const vfs = await vfsHarness();
    const stamps = createInstallStampAuthority({ vfs });
    const esbuildPlan = esbuildShadowPlan();
    const order: string[] = [];
    let releaseOp1!: () => void;
    const op1Gate = new Promise<void>((resolve) => {
      releaseOp1 = resolve;
    });
    let markOp1Started!: () => void;
    const op1Started = new Promise<void>((resolve) => {
      markOp1Started = resolve;
    });
    let releaseOp2!: () => void;
    const op2Gate = new Promise<void>((resolve) => {
      releaseOp2 = resolve;
    });
    let markOp2Started!: () => void;
    const op2Started = new Promise<void>((resolve) => {
      markOp2Started = resolve;
    });
    const authority = createPackageAcquisitionAuthority({
      stamps,
      adapter: adapterWith({
        install: async () => {
          order.push('op2:start');
          markOp2Started();
          await op2Gate;
          await seedTree(vfs);
          order.push('op2:end');
          return { result: result(), shadowPlan: esbuildPlan, packageJsonText: PACKAGE_JSON };
        },
      }),
    });

    // Op 1 holds the FIFO head.
    const op1 = authority.dispatch({
      type: 'guarded-mutation',
      resolveTransitions: () => [],
      mutate: async () => {
        order.push('op1:start');
        markOp1Started();
        await op1Gate;
        order.push('op1:end');
      },
    });
    await op1Started;

    // Queue op 2 (install), op 3 (child admission), op 4 (mutation) while op 1 is active.
    const op2 = authority.dispatch({ type: 'terminal-install', project: PROJECT, argv: [] });
    let childAdmitted = false;
    const childPromise = authority.reserveChildAdmission(`${ROOT}/entry.cjs`).then((res) => {
      childAdmitted = true;
      order.push('child:admitted');
      return res;
    });
    let op4Started = false;
    const op4 = authority.dispatch({
      type: 'guarded-mutation',
      resolveTransitions: () => [],
      mutate: async () => {
        op4Started = true;
        order.push('op4:start');
        order.push('op4:end');
      },
    });

    releaseOp1();
    await op1;
    await op2Started;
    await flushMicrotasks();
    expect(childAdmitted).toBe(false);
    expect(op4Started).toBe(false);

    releaseOp2();
    await op2;
    const child = await childPromise;
    expect(child.snapshot.runtimeBindings).toEqual([
      {
        adapterId: 'rifty.runtime-adapter.esbuild.v1',
        packagePath: `${ROOT}/node_modules/esbuild-wasm`,
      },
    ]);
    await flushMicrotasks();
    expect(op4Started).toBe(false);

    child.commit();
    await op4;
    expect(order).toEqual([
      'op1:start',
      'op1:end',
      'op2:start',
      'op2:end',
      'child:admitted',
      'op4:start',
      'op4:end',
    ]);
  });
});
