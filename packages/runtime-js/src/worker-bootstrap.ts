/// <reference lib="webworker" />
/**
 * Worker-side runtime bootstrap (ADR-0072).
 *
 * Extracted as an explicit `startRuntimeWorker()` function so host workers such
 * as `no-coi-toolchain-owner` can configure `TOOLCHAIN_REALM` and FS
 * composition and then start the runtime synchronously in the same chunk graph
 * without an extra sequential dynamic `import('@riftydev/runtime-js/worker')`
 * network waterfall. Standalone generic workers (`worker-entry.ts`) call
 * `startRuntimeWorker()` directly at module load.
 */

import { OpfsPreloadError, syncMirror } from '@riftydev/vfs';
import type { PersistFailureReport } from '@riftydev/vfs';
import { initializeBackend, installMemoryFs } from '@riftydev/vfs/internal';
import { Buffer } from './builtins/buffer.ts';
import { installProcessGlobals, setProcessCwd, writeProcessStdin } from './builtins/process.ts';
import { installTimerGlobals } from './builtins/timers.ts';
import { resolveVmEngineName, setVmEngineOverride } from './builtins/vm/engine-override.ts';
import { installWebGlobals } from './builtins/web-globals.ts';
import { installCloneAdmission } from './internal/clone-admission.ts';
import { installRealmStackHook } from './internal/error-stack-hook.ts';
import {
  isSandboxToolchainRealm,
  isSandboxToolchainResidentTransitionActive,
} from './internal/sandbox-toolchain-realm.ts';
import {
  composeRuntimeWorkerFs,
  setRuntimeWorkerModuleInvalidation,
} from './internal/worker-fs-composition.ts';
import { publishRuntimeGlobal } from './internal/worker-globals.ts';
import { runtimeWorkerOptionsFromName } from './internal/worker-startup-options.ts';
import { createModuleLoader } from './module-loader/index.ts';
import type { EvalRequest, EvalResult, HostMessage, ToolchainWorkerMessage } from './protocol.ts';
import { installConsole } from './repl/console.ts';
import { evalInRepl } from './repl/eval.ts';
import { inspect } from './repl/inspect.ts';
import { captureNotImplemented, snapshotTelemetry } from './telemetry/divergence-sink.ts';
import { handleWorkerFsRequest, serializeRuntimeError } from './worker-fs-rpc.ts';

declare const self: DedicatedWorkerGlobalScope;

export interface RuntimeWorkerHandles {
  readonly runtimeWorkerBackend: Promise<'opfs' | 'memory'>;
  readonly runtimeWorkerStorage: Promise<{
    readonly backend: 'opfs' | 'memory';
    readonly reason?: string;
  }>;
}

let started: RuntimeWorkerHandles | null = null;

export function startRuntimeWorker(): RuntimeWorkerHandles {
  if (started !== null) return started;

  const startup = runtimeWorkerOptionsFromName(self.name);
  const selectedVmEngine = startup.vmEngine;
  if (selectedVmEngine !== undefined) setVmEngineOverride(selectedVmEngine);

  installRealmStackHook();
  installProcessGlobals();
  installTimerGlobals();
  installWebGlobals();
  installCloneAdmission();
  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;

  function post(msg: ToolchainWorkerMessage): void {
    self.postMessage(msg);
  }

  const sink = {
    stdout(chunk: string) {
      post({ type: 'stdout', chunk });
    },
    stderr(chunk: string) {
      post({ type: 'stderr', chunk });
    },
  };

  let lastDiagnostic = '';
  function postDiagnosticIfChanged(): void {
    const payload = snapshotTelemetry();
    if (payload.length === 0) return;
    const serialized = JSON.stringify(payload);
    if (serialized === lastDiagnostic) return;
    lastDiagnostic = serialized;
    post({ type: 'diagnostic', payload });
  }

  async function evaluateExpression(req: EvalRequest): Promise<EvalResult> {
    if (req.cwd !== undefined) {
      setProcessCwd(req.cwd);
    }
    try {
      const value = await evalInRepl(req.code);
      if (value !== undefined) {
        post({ type: 'stdout', chunk: `${inspect(value)}\n` });
      }
      return { id: req.id, ok: true, value: undefined };
    } catch (err) {
      captureNotImplemented(err);
      if (err instanceof Error) {
        post({ type: 'stderr', chunk: `${err.stack ?? `${err.name}: ${err.message}`}\n` });
        const result: EvalResult = {
          id: req.id,
          ok: false,
          error: { name: err.name, message: err.message, stack: err.stack ?? '' },
        };
        return result;
      }
      const message = String(err);
      post({ type: 'stderr', chunk: `${message}\n` });
      return { id: req.id, ok: false, error: { name: 'Error', message } };
    }
  }

  async function flushWorkerFs() {
    const mirror = syncMirror() as { flush?: () => Promise<PersistFailureReport | undefined> };
    return await mirror.flush?.();
  }

  async function handleEval(req: EvalRequest): Promise<EvalResult> {
    const result = await evaluateExpression(req);
    await flushWorkerFs();
    return result;
  }

  const boot = (async () => {
    let backend: 'opfs' | 'memory';
    let reason: string | undefined;
    try {
      const initialized = await initializeBackend(
        startup.storage ?? (isSandboxToolchainRealm() ? { persistence: 'preferred' } : undefined),
        (event) => post({ type: 'progress', operation: 'boot', ...event }),
      );
      backend = initialized.backend;
      if (initialized.layoutIssue) {
        const message =
          initialized.layoutIssue.kind === 'legacy'
            ? 'The legacy per-file OPFS layout was not restored; old native files remain.'
            : 'Stored OPFS data was corrupt and was not restored.';
        post({ type: 'stderr', chunk: `[rifty] ${message}\n` });
      }
    } catch (err) {
      if (err instanceof OpfsPreloadError || startup.storage?.persistence === 'required') throw err;
      reason = err instanceof Error ? err.message : String(err);
      post({ type: 'stderr', chunk: `[rifty] VFS backend init failed, using memory: ${reason}\n` });
      installMemoryFs();
      backend = 'memory';
    }

    if (backend === 'memory')
      post({ type: 'progress', operation: 'boot', phase: 'storage-admitted' });

    try {
      if (resolveVmEngineName() === 'quickjs') {
        const { ensureVmEngineReady } = await import('./builtins/vm/quickjs-loader.ts');
        await ensureVmEngineReady();
      }
    } catch (err) {
      const errReason = err instanceof Error ? err.message : String(err);
      post({ type: 'stderr', chunk: `[rifty] QuickJS vm engine preload failed: ${errReason}\n` });
    }

    composeRuntimeWorkerFs();
    const active = syncMirror();
    const loader = createModuleLoader(active, { cwd: '/' });
    setRuntimeWorkerModuleInvalidation(() => loader.invalidate());

    const replRequire = (specifier: string): unknown => loader.require(specifier, '/__repl__.js');
    const replImport = (specifier: string): Promise<unknown> =>
      loader.import(specifier, '/__repl__.js');
    publishRuntimeGlobal('require', replRequire);
    publishRuntimeGlobal('import', replImport);
    (self as unknown as { require: typeof replRequire }).require = replRequire;
    (self as unknown as { __riftyImport: typeof replImport }).__riftyImport = replImport;

    installConsole(sink);
    return { backend, loader, ...(reason === undefined ? {} : { reason }) };
  })();

  self.addEventListener('message', async (event: MessageEvent<HostMessage>) => {
    const msg = event.data;
    if (msg.type === 'ping') {
      post({ type: 'pong' });
      return;
    }
    if (msg.type === 'stdin') {
      writeProcessStdin(msg.data);
      return;
    }
    if (msg.type === 'vm-config') {
      setVmEngineOverride(msg.engine);
      return;
    }
    const { loader } = await boot;
    switch (msg.type) {
      case 'load-fixture': {
        if (isSandboxToolchainResidentTransitionActive()) {
          post({
            type: 'stderr',
            chunk:
              'SandboxToolchainBusyError: runtime fixture cannot enter during owned toolchain operation\n',
          });
          break;
        }
        const mirror = syncMirror();
        if (typeof mirror.loadFixture === 'function') {
          mirror.loadFixture(msg.files);
        }
        loader.invalidate();
        break;
      }
      case 'eval': {
        if (isSandboxToolchainResidentTransitionActive()) {
          post({
            type: 'result',
            result: {
              id: msg.request.id,
              ok: false,
              error: {
                name: 'SandboxToolchainBusyError',
                message: 'runtime eval cannot enter during resident launch transition',
              },
            },
          });
          break;
        }
        const result = await handleEval(msg.request);
        post({ type: 'result', result });
        postDiagnosticIfChanged();
        break;
      }
      case 'fs': {
        if (isSandboxToolchainResidentTransitionActive()) {
          post({
            type: 'fs-result',
            result: {
              id: msg.request.id,
              ok: false,
              error: {
                name: 'SandboxToolchainBusyError',
                message: 'runtime fs cannot enter during resident launch transition',
              },
            },
          });
          break;
        }
        const result = await handleWorkerFsRequest(msg.request, {
          fs: syncMirror(),
          invalidate: () => loader.invalidate(),
          flush: flushWorkerFs,
        });
        post({ type: 'fs-result', result });
        break;
      }
    }
  });

  void boot.then(
    () => post({ type: 'ready' }),
    (error: unknown) => {
      if (isSandboxToolchainRealm()) {
        post({ type: 'toolchain-terminal', reason: 'closed', error: serializeRuntimeError(error) });
        return;
      }
      setTimeout(() => {
        throw error;
      }, 0);
    },
  );

  started = {
    runtimeWorkerBackend: boot.then(({ backend }) => backend),
    runtimeWorkerStorage: boot.then(({ backend, reason }) => ({ backend, reason })),
  };
  return started;
}
