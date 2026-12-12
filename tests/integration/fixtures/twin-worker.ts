import { parentPort } from 'node:worker_threads';
import {
  clearKernelDispatcher,
  getKernelDispatcher,
  globalProcessManager,
} from '../../../packages/kernel/src/index.ts';
import { DEFAULT_PAYLOAD_CAPACITY, SabRing } from '../../../packages/kernel/src/ipc/sab-ring.ts';
import { SyncRpcClient } from '../../../packages/kernel/src/ipc/sync-client.ts';
import { installProcessFederation } from '../../../packages/kernel/src/process-manager.ts';
import {
  publishKernelProcessSpec,
  publishKernelSyncApi,
} from '../../../packages/kernel/src/shared-globals.ts';
import {
  setKernelWorkerUrl,
  setWorkerFactoryForTests,
} from '../../../packages/kernel/src/spawn-worker.ts';
import {
  type WorkerInitMessage,
  type WorkerSpawnSpec,
  awaitWorkerTermination,
  runEntryLifecycle,
} from '../../../packages/kernel/src/worker-entry.ts';
import { workerInputReader } from '../../../packages/kernel/src/worker-stdin-rpc.ts';
import {
  bindWorkerStdioOutput,
  sealWorkerOutput,
  workerOutputAttestation,
} from '../../../packages/kernel/src/worker-stdio-drain.ts';
import { registerNetBuiltins } from '../../../packages/net/src/register-builtins.ts';
import { readNodeEntryBootstrap } from '../../../packages/runtime-js/src/builtins/node-entry-runtime-config.ts';
import { configureNodeEntryWorker } from '../../../packages/runtime-js/src/builtins/node-entry-url.ts';
import { runNodeEntry } from '../../../packages/runtime-js/src/builtins/node-entry.ts';
import { installTimerGlobals } from '../../../packages/runtime-js/src/builtins/timers.ts';
import {
  SyncRpcFsSync,
  drainProgramEntry,
  installConsole,
  installRuntimeJsFsHandlers,
} from '../../../packages/runtime-js/src/index.ts';
import { installNodeRuntime } from '../../../packages/runtime-js/src/ipc/install-process.ts';
import { setSyncMirror } from '../../../packages/vfs/src/internal/index.ts';
import { TWIN_CATALOGUE } from '../../../tools/shadow-registry/src/twins/index.ts';
import { nodeWorker } from './twin-worker-adapter.ts';

if (parentPort === null) throw new Error('no parentPort');
const hostPort = parentPort;
const workerSelfUrl = new URL(import.meta.url);
Object.defineProperties(globalThis, {
  WorkerGlobalScope: { value: class WorkerGlobalScope {}, configurable: true },
  postMessage: {
    value: (m: unknown) => hostPort.postMessage(m),
    configurable: true,
    writable: true,
  },
  crossOriginIsolated: { value: true, configurable: true },
});

setKernelWorkerUrl(workerSelfUrl.href);
configureNodeEntryWorker(workerSelfUrl.href, { RIFTY_KERNEL_WORKER_URL: workerSelfUrl.href });
setWorkerFactoryForTests(() => nodeWorker(workerSelfUrl));
installTimerGlobals();
registerNetBuiltins();

hostPort.once('message', async (msg: WorkerInitMessage) => {
  if (msg?.type !== 'init' || msg.spec === undefined) return;
  const spec: WorkerSpawnSpec = msg.spec;
  const ring = SabRing.attach(spec.syncRing, spec.payloadCapacity ?? DEFAULT_PAYLOAD_CAPACITY);
  const client = new SyncRpcClient(ring);
  const syncApi = {
    call: (method: string, params: unknown) => client.call(method, params),
    callBinary: (method: string, params: unknown) => client.callBinary(method, params),
  };
  publishKernelSyncApi(syncApi);
  const vfs = new SyncRpcFsSync(syncApi.call, syncApi.callBinary);
  setSyncMirror(vfs);
  clearKernelDispatcher();
  installRuntimeJsFsHandlers(getKernelDispatcher(), () => vfs);
  installProcessFederation(globalProcessManager);

  const stdout = bindWorkerStdioOutput(
    spec.stdio.stdout,
    spec.outputState,
    'stdout',
    spec.stdio.ipc,
  );
  const stderr = bindWorkerStdioOutput(
    spec.stdio.stderr,
    spec.outputState,
    'stderr',
    spec.stdio.ipc,
  );
  publishKernelProcessSpec({
    awaitTermination: awaitWorkerTermination,
    pid: spec.pid,
    ppid: spec.ppid,
    argv: spec.argv,
    env: spec.env,
    cwd: spec.cwd,
    stdio: {
      stdout,
      stderr,
      stdin: spec.stdio.stdin,
      ...(spec.stdinMode === 'pull' ? { input: workerInputReader(syncApi) } : {}),
      ipc: spec.stdio.ipc,
    },
  });

  const twinSubstitution = {
    catalogue: TWIN_CATALOGUE,
    onRedirect: (event: { packageName: string; version: string }) =>
      stderr.write(new TextEncoder().encode(`[redirect] ${event.packageName}@${event.version}\n`)),
    ensureTwin: (pkg: string, ver: string): string | null => {
      const root = `/.rifty/twins/${pkg.replace('/', '+')}@${ver}/node_modules/${pkg}`;
      return vfs.statSyncOrNull(root)?.isDirectory ? root : null;
    },
  };

  let thread = false;
  const outcome = await runEntryLifecycle(spec, {
    preEntryHook: async () => {
      await installNodeRuntime(spec);
      const proc = globalThis.process;
      installConsole({
        stdout: (chunk: string) => proc.stdout.write(chunk),
        stderr: (chunk: string) => proc.stderr.write(chunk),
      });
    },
    drainHook: null,
    async runEntry() {
      const launch = readNodeEntryBootstrap().launch;
      const entryPath = spec.argv[1];
      if (!entryPath) throw new Error('missing node entry');
      thread = launch.kind === 'worker-thread';
      const entry = runNodeEntry({
        vfs,
        entryPath,
        cwd: spec.cwd,
        twinSubstitution,
        ...(launch.kind === 'program' && launch.bin ? { bin: true } : {}),
      });
      if (thread) await entry;
      else await drainProgramEntry(entry, { capMs: 30000 });
    },
    writeStderr(bytes) {
      stderr.write(bytes);
    },
  });

  if ((!thread || outcome.threw) && sealWorkerOutput(spec.outputState)) {
    hostPort.postMessage({
      type: 'exit',
      code: outcome.code,
      attestation: workerOutputAttestation(spec.outputState),
    });
  }
});
