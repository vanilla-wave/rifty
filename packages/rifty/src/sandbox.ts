import type { RuntimeController, RuntimeFs, RuntimeOptions } from '@riftydev/runtime-js';
import { detectCapabilities } from '@riftydev/runtime-js/env/capabilities';
import {
  type ToolchainApplySnapshotRequest,
  type ToolchainInstallRequest,
  type ToolchainOpenRequest,
  type ToolchainRunBinRequest,
  type ToolchainRuntimeController,
  type ToolchainRuntimeOptions,
  type ToolchainSnapshotSource,
  captureRuntimeStartupOptions,
  spawnRuntime,
  spawnToolchainRuntime,
} from '@riftydev/runtime-js/internal';
import {
  type SyncFsBridge,
  connectSyncFsBridge,
  registerServiceWorker,
} from '@riftydev/service-worker';
import type { CapabilityCheck } from './capabilities.ts';
import {
  type SandboxCapabilityFeature,
  type SandboxCapabilityReport,
  buildToolchainCapabilityReport,
} from './sandbox-capability-report.ts';
export type { SandboxCapabilityFeature, SandboxCapabilityReport };
import { createSandboxEvents } from './sandbox-events.ts';
import { delegateSandboxFs } from './sandbox-fs.ts';
import { mountToolchainPreview, previewUrl } from './sandbox-preview.ts';
import {
  type SandboxProject,
  type SandboxProjectOptions,
  createSandboxProject,
} from './sandbox-project.ts';

/** Which VFS backend booted. */
export type VfsBackend = 'opfs' | 'memory';

export interface VfsBootInfo {
  readonly backend: VfsBackend;
  /** Set only when OPFS init failed and the sandbox fell back to memory. */
  readonly reason?: string;
}

interface CreateSandboxCommonOptions {
  /**
   * Service-worker script URL used for preview/HMR routing. Default `/sw.js`.
   * Must be same-origin and registrable at a scope covering the preview routes.
   */
  readonly serviceWorkerUrl?: string;
  /** Skip service-worker registration (eval-only / headless use). Default false. */
  readonly skipServiceWorker?: boolean;
  /** Sink for fallback and startup storage diagnostics. Default `console`. */
  readonly logger?: Pick<Console, 'warn' | 'error'>;
}

export interface GenericCreateSandboxOptions extends CreateSandboxCommonOptions {
  /** Require COI by default; explicit false admits the generic no-COI baseline. */
  readonly requireCrossOriginIsolation?: boolean;
  /** Bundler-resolved generic `@riftydev/runtime-js/worker` URL. */
  readonly workerUrl: string | URL;
  readonly toolchain?: undefined;
}

export interface ToolchainCreateSandboxOptions extends CreateSandboxCommonOptions {
  /** no-COI vm defaults to rewrite; quickjs opts into the preloaded real realm (ADR-0383). */
  readonly vmEngine?: RuntimeOptions['vmEngine'];
  /** Selected native OPFS root and persistence policy; default preferred/origin root. */
  readonly storage?: ToolchainRuntimeOptions['storage'];
  /** Worker import/preload/handshake budget, initial and restart; default 10000ms. */
  readonly startupTimeoutMs?: number;
  /** Explicit admission for the shared-memory-free tier. */
  readonly requireCrossOriginIsolation: false;
  /** Bundler-resolved `@riftydev/workbench/no-coi-toolchain-worker` URL. */
  readonly toolchain: { readonly workerUrl: string | URL; readonly registryUrl?: string };
}

export type SandboxOpening<T extends Sandbox> = Promise<T> & {
  readonly runtime: Pick<RuntimeController, 'on'>;
};

export type CreateSandboxOptions = GenericCreateSandboxOptions | ToolchainCreateSandboxOptions;

export interface SandboxResidentBin {
  readonly port: number;
  readonly previewUrl: string;
}

export interface SandboxStartBinInput {
  readonly cwd: string;
  readonly binPath: string;
  readonly args: readonly string[];
  readonly port: number;
}

export type SandboxSnapshotSource = ToolchainSnapshotSource;
export type SandboxApplySnapshotInput = ToolchainApplySnapshotRequest;

export interface SandboxToolchain {
  /** Configured endpoint, not network reachability; per-call install overrides do not connect it. */
  readonly registryConnected: boolean;
  install(input: ToolchainInstallRequest): Promise<void>;
  /** Open saved files without installation admission or acquisition. */
  open(input: ToolchainOpenRequest): Promise<void>;
  /** Explicitly validate/apply the published producer archive; default conflicts reject. */
  applySnapshot(input: SandboxApplySnapshotInput): Promise<void>;
  runBin(input: ToolchainRunBinRequest): Promise<{ readonly exitCode: number }>;
  startBin(input: SandboxStartBinInput): Promise<SandboxResidentBin>;
}

export interface SandboxPreviewTarget {
  src: string;
}

export interface SandboxRestartOptions {
  readonly preview: SandboxPreviewTarget;
  readonly beforeStart?: (fs: RuntimeFs) => void | Promise<void>;
}

export interface SandboxRestartReport {
  readonly unflushedWrites: boolean;
  readonly resident: SandboxResidentBin | null;
}

export interface Sandbox {
  /** Framework-agnostic JS runtime controller (`eval` / `reset` / `on` / …). */
  readonly runtime: RuntimeController;
  /**
   * Worker-owned filesystem RPC surface for AI-agent style file IO. Paths
   * anchor at the VFS root (`/`), not the guest cwd — see `RuntimeFs` TSDoc.
   */
  readonly fs: RuntimeFs;
  /**
   * Which VFS backend booted. Generic mode reports the page-realm probe; toolchain
   * mode reports its one authoritative runtime Worker backend, keeping the last
   * booted report until a restart replacement is ready.
   */
  readonly vfs: VfsBootInfo;
  /** Capability probe taken at boot. */
  readonly capabilities: CapabilityCheck;
  /** Set only when service-worker registration failed (preview unavailable, rest works). */
  readonly swError?: string;
  /**
   * Tear down the runtime worker. Realm-global state (the VFS backend and the
   * registered service worker) is intentionally left in place — see the
   * realm-scoped note on {@link createSandbox}.
   */
  dispose(): void;
}

export interface ToolchainSandbox extends Sandbox {
  project(options: SandboxProjectOptions): SandboxProject;
  readonly toolchain: SandboxToolchain;
  readonly capabilityReport: SandboxCapabilityReport;
  restart(options: SandboxRestartOptions): Promise<SandboxRestartReport>;
  /** Replace the Worker without relaunching its resident; host owns the preview element. */
  stopResident(): Promise<SandboxRestartReport>;
}

/**
 * Test injection seam — mirrors the playground `boot.ts` pattern so the boot
 * pipeline is unit-testable without a DOM, Worker, or OPFS. Every field defaults
 * to the real implementation.
 */
export interface SandboxDeps {
  readonly detect?: () => CapabilityCheck;
  readonly initVfs?: () => Promise<VfsBackend>;
  readonly registerSw?: (url: string) => Promise<unknown>;
  readonly connectSyncFs?: (
    handler: (bytes: Uint8Array, reply: MessagePort, caller: string) => void,
  ) => Promise<{ readonly endpoint: string; dispose(): void }>;
  readonly mountPreview?: (port: number, ownerToken: string) => Promise<() => void>;
  readonly spawn?: (opts: RuntimeOptions) => RuntimeController;
  readonly logger?: Pick<Console, 'warn' | 'error'>;
}

export const COI_REQUIRED_MESSAGE =
  'rifty: cross-origin isolation is not active — SharedArrayBuffer and Atomics ' +
  'are unavailable, so sync IPC cannot start. Serve with COOP/COEP headers ' +
  '(Cross-Origin-Opener-Policy: same-origin, Cross-Origin-Embedder-Policy: ' +
  'require-corp or credentialless), or pass requireCrossOriginIsolation: false ' +
  'to bypass this guard.';

/**
 * Boot a rifty sandbox in one call (EPIC B / B2): probe capabilities →
 * (optionally) assert cross-origin isolation → bring up the VFS backend (OPFS,
 * falling back to memory) → (optionally) register the preview service worker →
 * spawn the JS runtime worker. Framework-free: no DOM, no Solid — it returns a
 * live {@link RuntimeController}, the same one the playground drives.
 *
 * Boot order is load-bearing and matches the playground: COI must hold before
 * any SAB-backed IPC, and the VFS surface must exist before the first `fs.*`.
 * Degradations are non-fatal and surfaced on the result — VFS init failure
 * falls back to memory (`vfs.reason`), SW registration failure sets `swError`.
 *
 * **Realm-scoped (v0.1).** Generic mode's page VFS and the service worker are
 * realm-global singletons (ADR-0070 D4). Toolchain mode owns VFS/runtime inside
 * its selected Worker. {@link Sandbox.dispose} tears down only that Worker; the
 * service-worker registration persists. Register your
 * `opening.runtime.on(...)` handler before awaiting to observe boot; events are
 * not replayed. The subscription remains active on the resolved sandbox.
 *
 * @param options - generic or explicit toolchain Worker configuration.
 * @param deps - test-only injection seam; leave empty in production.
 */
export function createSandbox(
  options: ToolchainCreateSandboxOptions,
  deps?: SandboxDeps,
): SandboxOpening<ToolchainSandbox>;
export function createSandbox(
  options: GenericCreateSandboxOptions,
  deps?: SandboxDeps,
): SandboxOpening<Sandbox>;
export function createSandbox(
  options: CreateSandboxOptions,
  deps?: SandboxDeps,
): SandboxOpening<Sandbox | ToolchainSandbox>;
export function createSandbox(
  options: CreateSandboxOptions,
  deps: SandboxDeps = {},
): SandboxOpening<Sandbox | ToolchainSandbox> {
  const events = createSandboxEvents();
  const opening = bootSandbox(options, deps, events).catch((error) => {
    events.clear();
    throw error;
  });
  return Object.defineProperty(opening, 'runtime', {
    value: Object.freeze({ on: events.on }),
    enumerable: true,
  }) as SandboxOpening<Sandbox | ToolchainSandbox>;
}

async function bootSandbox(
  options: CreateSandboxOptions,
  deps: SandboxDeps,
  events: ReturnType<typeof createSandboxEvents>,
): Promise<Sandbox | ToolchainSandbox> {
  const requireCrossOriginIsolation: unknown = options.requireCrossOriginIsolation;
  if (
    (requireCrossOriginIsolation !== undefined ||
      Object.hasOwn(options, 'requireCrossOriginIsolation')) &&
    typeof requireCrossOriginIsolation !== 'boolean'
  ) {
    throw new TypeError(
      'sandbox requireCrossOriginIsolation must be a boolean; use literal false to disable isolation',
    );
  }
  const logger = deps.logger ?? options.logger ?? console;
  const detect = deps.detect ?? detectCapabilities;
  const capabilities = detect();

  if (options.toolchain !== undefined && requireCrossOriginIsolation !== false) {
    throw new TypeError('sandbox toolchain mode requires requireCrossOriginIsolation: false');
  }
  if ((requireCrossOriginIsolation ?? true) && !capabilities.capabilities.crossOriginIsolated) {
    throw new Error(COI_REQUIRED_MESSAGE);
  }

  if (options.toolchain !== undefined) {
    const startup = captureRuntimeStartupOptions({
      vmEngine: options.vmEngine ?? 'rewrite',
      storage: options.storage,
      startupTimeoutMs: options.startupTimeoutMs,
    });
    const workerUrl = String(options.toolchain.workerUrl);
    const registryUrl = options.toolchain.registryUrl;
    if (
      registryUrl !== undefined &&
      (typeof registryUrl !== 'string' ||
        registryUrl.trim().length === 0 ||
        registryUrl.includes('\0'))
    )
      throw new TypeError('toolchain.registryUrl must be a non-empty string without NUL');
    const swBoot = bootServiceWorker(options, deps, logger);
    return bootToolchainSandbox(
      {
        ...startup,
        workerUrl,
        ...(registryUrl === undefined ? {} : { registryUrl }),
        vmEngine: startup.vmEngine ?? 'rewrite',
        capabilities,
        skipServiceWorker: options.skipServiceWorker === true,
      },
      swBoot,
      deps,
      logger,
      events,
    );
  }

  const vfs = await bootVfs(
    deps.initVfs ?? (async () => (await import('./default-vfs.ts')).initBackend()),
    logger,
  );
  const { swError } = await bootServiceWorker(options, deps, logger);

  const spawn = deps.spawn ?? spawnRuntime;
  const native = spawn({ workerUrl: String(options.workerUrl) });
  const detach = native.on(events.emit);
  const dispose = () => {
    detach();
    events.clear();
    native.dispose();
  };
  const runtime = { ...native, on: events.on, dispose };

  return {
    runtime,
    fs: runtime.fs,
    vfs,
    capabilities,
    ...(swError === undefined ? {} : { swError }),
    dispose() {
      runtime.dispose();
    },
  };
}

function logToolchainStartup(
  runtime: ToolchainRuntimeController,
  logger: Pick<Console, 'warn' | 'error'>,
): () => void {
  return runtime.on((event) => {
    if (event.type === 'stderr') logger.warn(event.chunk);
  });
}

async function bootToolchainSandbox(
  options: ToolchainRuntimeOptions & {
    readonly workerUrl: string;
    readonly registryUrl?: string;
    readonly vmEngine: NonNullable<RuntimeOptions['vmEngine']>;
    readonly capabilities: CapabilityCheck;
    readonly skipServiceWorker: boolean;
  },
  swBoot: Promise<{ readonly swError?: string }>,
  deps: SandboxDeps,
  logger: Pick<Console, 'warn' | 'error'>,
  events: ReturnType<typeof createSandboxEvents>,
): Promise<ToolchainSandbox> {
  const connectBridge = deps.connectSyncFs ?? connectSyncFsBridge;
  const mountPreview = deps.mountPreview ?? mountToolchainPreview;
  let current: ToolchainRuntimeController | null = spawnToolchainRuntime(options);
  const activeCurrent = (): ToolchainRuntimeController => {
    if (current === null) throw new Error('Sandbox is disposed');
    return current;
  };
  let childBridge: SyncFsBridge | null = null;
  let childPort: MessagePort | null = null;
  let childProcessesEnabled = false;
  let bootAborted = false;
  const closeChildBridge = (): void => {
    childBridge?.dispose();
    childBridge = null;
    childPort?.close();
    childPort = null;
  };
  const openChildChannel = async (): Promise<{
    readonly endpoint: string;
    readonly port2: MessagePort;
  } | null> => {
    closeChildBridge();
    if (
      !childProcessesEnabled ||
      (deps.connectSyncFs === undefined &&
        (typeof navigator === 'undefined' || !navigator.serviceWorker))
    )
      return null;
    const channel = new MessageChannel();
    try {
      const bridge = await connectBridge((bytes, reply, caller) => {
        const transfer: Transferable[] =
          bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
            ? [reply, bytes.buffer]
            : [reply];
        channel.port1.postMessage({ bytes, caller }, transfer);
      });
      if (bootAborted) {
        bridge.dispose();
        channel.port1.close();
        channel.port2.close();
        return null;
      }
      childBridge = bridge;
      childPort = channel.port1;
      return { endpoint: bridge.endpoint, port2: channel.port2 };
    } catch (error) {
      channel.port1.close();
      channel.port2.close();
      closeChildBridge();
      logger.warn(`[rifty] no-COI children unavailable: ${String(error)}`);
      return null;
    }
  };
  const connectChildren = async (target: ToolchainRuntimeController): Promise<void> => {
    const opened = await openChildChannel();
    if (opened !== null) target.connectChildProcesses(opened.endpoint, opened.port2);
  };
  let vfs: VfsBootInfo;
  let swError: string | undefined;
  let initialWorker: ToolchainRuntimeController | null = current;
  const detachStartup = logToolchainStartup(initialWorker, logger);
  const detachOpening = initialWorker.on(events.emit);
  // Overlap Service Worker activation + sync-FS bridge handshake with Worker fetch/parse/OPFS boot.
  const swAndChildReady = swBoot.then(async (result) => {
    swError = result.swError;
    childProcessesEnabled = !options.skipServiceWorker && swError === undefined;
    return childProcessesEnabled ? await openChildChannel() : null;
  });
  let residentRequest: ReturnType<ToolchainRuntimeController['snapshotResidentRequest']>;
  try {
    const [, openedChild] = await Promise.all([initialWorker.toolchainReady, swAndChildReady]);
    if (openedChild !== null) {
      initialWorker.connectChildProcesses(openedChild.endpoint, openedChild.port2);
    }
    vfs = initialWorker.toolchainVfs;
    residentRequest = initialWorker.snapshotResidentRequest();
  } catch (error) {
    bootAborted = true;
    closeChildBridge();
    void swAndChildReady.then((opened) => {
      opened?.port2.close();
      closeChildBridge();
    });
    initialWorker.dispose();
    current = null;
    throw error;
  } finally {
    detachStartup();
    detachOpening();
    initialWorker = null;
  }

  const ownerToken = `sdk-${crypto.randomUUID()}`;
  let detachCurrent: () => void = () => {};
  let tearPreview: (() => void) | null = null;
  let previewMountToken = 0;
  let pendingWrites = 0;
  let unflushedMarker = false;
  let restarting = false;
  let disposed = false;
  let generation = 0;
  let activation: ReturnType<ToolchainRuntimeController['snapshotToolchainState']> = null;

  const emit = events.emit;

  const attachCurrent = (): void => {
    detachCurrent();
    const target = activeCurrent();
    detachCurrent = target.on((event) => {
      if (event.type === 'exit' && event.reason === 'error') {
        if (pendingWrites > 0) unflushedMarker = true;
        previewMountToken += 1;
        tearPreview?.();
        tearPreview = null;
      }
      emit(event);
    });
  };
  attachCurrent();

  function assertLive(): void {
    if (disposed) throw new Error('Sandbox is disposed');
  }

  function restartBusyError(): Error {
    const error = new Error('sandbox restart is already active');
    error.name = 'SandboxRestartBusyError';
    return error;
  }

  function assertOperable(): void {
    assertLive();
    if (restarting) throw restartBusyError();
  }

  async function trackedMutation<T>(operation: () => Promise<T>): Promise<T> {
    pendingWrites += 1;
    try {
      return await operation();
    } catch (error) {
      const effects = (error as { effects?: { applied?: string } } | null)?.effects;
      if (effects !== undefined && effects.applied !== 'no') unflushedMarker = true;
      throw error;
    } finally {
      pendingWrites -= 1;
    }
  }

  function callbackFs(target: ToolchainRuntimeController): RuntimeFs {
    return delegateSandboxFs(() => target.fs, trackedMutation);
  }

  const fs: RuntimeFs = delegateSandboxFs(() => {
    assertOperable();
    return activeCurrent().fs;
  }, trackedMutation);

  const runtime: RuntimeController = {
    async eval(code, evalOptions) {
      assertOperable();
      return await activeCurrent().eval(code, evalOptions);
    },
    fs,
    writeStdin(data) {
      assertOperable();
      activeCurrent().writeStdin(data);
    },
    async reset() {
      assertOperable();
      return await activeCurrent().reset();
    },
    dispose() {
      disposeSandbox();
    },
    on: events.on,
    writeFile(path, content) {
      assertOperable();
      activeCurrent().writeFile(path, content);
    },
    isReady: () => !disposed && !restarting && current !== null && current.isReady(),
  };

  const mountResidentPreview = async (
    port: number,
    owner: ToolchainRuntimeController,
  ): Promise<SandboxResidentBin> => {
    const mountToken = ++previewMountToken;
    tearPreview?.();
    tearPreview = null;
    const tear = await mountPreview(port, ownerToken);
    if (disposed || current !== owner || previewMountToken !== mountToken || !owner.isReady()) {
      tear();
      throw new Error(
        disposed ? 'Sandbox is disposed' : 'Sandbox worker was replaced or terminated',
      );
    }
    tearPreview = tear;
    return { port, previewUrl: previewUrl(port) };
  };

  const toolchain: SandboxToolchain = {
    get registryConnected() {
      return options.registryUrl !== undefined;
    },
    async applySnapshot(input) {
      assertOperable();
      await activeCurrent().toolchain.applySnapshot(input);
    },
    async open(input) {
      assertOperable();
      await activeCurrent().toolchain.open(input);
    },
    async install(input) {
      assertOperable();
      await activeCurrent().toolchain.install(input);
    },
    async runBin(input) {
      assertOperable();
      return await activeCurrent().toolchain.runBin(input);
    },
    async startBin(input) {
      assertOperable();
      const target = activeCurrent();
      const resident = await target.toolchain.startBin(input);
      residentRequest = target.snapshotResidentRequest();
      return await mountResidentPreview(resident.port, target);
    },
  };
  Object.defineProperty(runtime, 'toolchain', {
    value: toolchain,
    configurable: false,
    enumerable: true,
    writable: false,
  });

  function disposeSandbox(): void {
    if (disposed) return;
    disposed = true;
    previewMountToken += 1;
    closeChildBridge();
    tearPreview?.();
    tearPreview = null;
    detachCurrent();
    detachCurrent = () => {};
    current?.dispose();
    current = null;
    activation = null;
    residentRequest = null;
    events.clear();
  }

  async function restart(restartOptions: SandboxRestartOptions): Promise<SandboxRestartReport> {
    return replaceWorker({ restart: restartOptions });
  }

  async function replaceWorker(
    operation: { readonly restart: SandboxRestartOptions } | { readonly stop: true },
  ): Promise<SandboxRestartReport> {
    assertLive();
    if (restarting) {
      throw restartBusyError();
    }
    restarting = true;
    try {
      let relaunch: SandboxRestartOptions | null = null;
      if ('restart' in operation) {
        const restartOptions = operation.restart;
        if (restartOptions === null || typeof restartOptions !== 'object') {
          throw new TypeError('sandbox restart options must be an object');
        }
        const preview = restartOptions.preview;
        const beforeStart = restartOptions.beforeStart;
        if (preview === null || typeof preview !== 'object' || typeof preview.src !== 'string') {
          throw new TypeError('sandbox restart preview must expose a string src');
        }
        if (beforeStart !== undefined && typeof beforeStart !== 'function') {
          throw new TypeError('sandbox restart beforeStart must be a function');
        }
        relaunch = { preview, beforeStart };
      } else {
        residentRequest = null;
      }

      const previous = activeCurrent();
      const currentActivation = previous.snapshotToolchainState();
      if (currentActivation !== null) activation = currentActivation;
      if (pendingWrites > 0) unflushedMarker = true;
      previewMountToken += 1;
      tearPreview?.();
      tearPreview = null;
      detachCurrent();
      emit({ type: 'exit', reason: 'reset' });
      if (pendingWrites > 0) unflushedMarker = true;
      if (disposed) throw new Error('Sandbox was disposed during restart');
      previous.dispose();
      closeChildBridge();

      const next = spawnToolchainRuntime(options);
      current = next;
      attachCurrent();
      const detachRestartStartup = logToolchainStartup(next, logger);
      try {
        await next.toolchainReady;
        if (activation !== null) await next.restoreToolchainState(activation);
        if (childProcessesEnabled) await connectChildren(next);
        vfs = next.toolchainVfs;
      } catch (error) {
        closeChildBridge();
        throw error;
      } finally {
        detachRestartStartup();
      }
      // The restored controller owns recovery now, including writes from a failing callback.
      activation = null;
      await relaunch?.beforeStart?.(callbackFs(next));

      let resident: SandboxResidentBin | null = null;
      if (relaunch !== null && residentRequest !== null) {
        const started = await next.toolchain.startBin(residentRequest);
        residentRequest = next.snapshotResidentRequest();
        resident = await mountResidentPreview(started.port, next);
        generation += 1;
        relaunch.preview.src = `${resident.previewUrl}?riftyRestart=${generation}`;
      }
      const unflushedWrites = unflushedMarker;
      unflushedMarker = false;
      return { unflushedWrites, resident };
    } finally {
      restarting = false;
    }
  }

  return {
    runtime,
    fs,
    project(projectOptions) {
      assertOperable();
      return createSandboxProject(projectOptions, {
        registryUrl: options.registryUrl,
        current() {
          assertOperable();
          return activeCurrent();
        },
        mutate: trackedMutation,
        recordEffects(effects) {
          if (
            effects.applied !== 'no' &&
            (effects.persistence === 'failed' || effects.persistence === 'unknown')
          )
            unflushedMarker = true;
        },
        async replace(target) {
          if (disposed || restarting) {
            target.dispose();
            return 'terminated';
          }
          if (target !== current) return 'replaced';
          unflushedMarker = true;
          await restart({ preview: { src: '' } });
          return 'replaced';
        },
      });
    },
    get vfs() {
      return vfs;
    },
    capabilities: options.capabilities,
    toolchain,
    capabilityReport: buildToolchainCapabilityReport(childBridge !== null, options.vmEngine),
    ...(swError === undefined ? {} : { swError }),
    restart,
    stopResident() {
      return replaceWorker({ stop: true });
    },
    dispose: disposeSandbox,
  };
}

async function bootServiceWorker(
  options: CreateSandboxOptions,
  deps: SandboxDeps,
  logger: Pick<Console, 'warn'>,
): Promise<{ readonly swError?: string }> {
  if (options.skipServiceWorker) return {};
  const registerSw = deps.registerSw ?? ((url: string) => registerServiceWorker(url));
  try {
    await registerSw(options.serviceWorkerUrl ?? '/sw.js');
    return {};
  } catch (err) {
    const swError = reasonOf(err);
    logger.warn(`[rifty] service worker registration failed: ${swError}`);
    return { swError };
  }
}

/** Resolve the VFS backend, catching init failure and degrading to memory. Never throws. */
async function bootVfs(
  initVfs: () => Promise<VfsBackend>,
  logger: Pick<Console, 'warn'>,
): Promise<VfsBootInfo> {
  try {
    return { backend: await initVfs() };
  } catch (err) {
    const reason = reasonOf(err);
    logger.warn(`[rifty] VFS backend init failed, falling back to memory: ${reason}`);
    return { backend: 'memory', reason };
  }
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
