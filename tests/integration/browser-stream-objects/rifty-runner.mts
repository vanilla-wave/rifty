// Runs a CJS fixture in rifty's in-process runtime with net/http/https registered:
//   mode: 'today' -> rifty's hand-written `@riftydev/io` stream core
//   mode: 'core'  -> Node v24.16.0's generated stream core (`createNodeStreamCore`) for `stream`
//                    and `stream/promises`, leaving EVERY other rifty object (`fs`, `http`, `net`,
//                    `process`, `crypto`, `zlib`, `stream/web`) untouched as it is on `main` today.
// Installs a seeded `NodeProcess` whose `stdin` MessagePort receives `{ kind: 'stdin:eof' }` before
// the entry runs, matching `runInNode`'s `child.stdin.end()` so both sides see identical stdin EOF.
// Bundled once per test run with esbuild into a temp `.mjs` file so each cell starts in ~50 ms
// rather than paying tsx compilation per process.
// usage: node <bundled>/rifty-runner.mjs SPEC.json
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { coreBindings } from '../../../packages/io/src/streams/node/bindings.ts';
import createNodeStreamCore from '../../../packages/io/src/streams/node/generated/node-streams.js';
import { registerNetBuiltins } from '../../../packages/net/src/register-builtins.ts';
import { refreshRuntimeJsProcessBuiltin } from '../../../packages/runtime-js/src/builtins/index.ts';
import * as life from '../../../packages/runtime-js/src/builtins/process-lifecycle-events.ts';
import {
  patchPromiseForNextTick,
  setProcessCwd,
} from '../../../packages/runtime-js/src/builtins/process.ts';
import { installNodeProcessShim } from '../../../packages/runtime-js/src/ipc/install-process.ts';
import {
  createModuleLoader,
  createModuleLoaderWithBuiltinOverrides,
} from '../../../packages/runtime-js/src/module-loader/loader.ts';
import { syncMirror } from '../../../packages/vfs/src/index.ts';
import { installMemoryFs } from '../../../packages/vfs/src/internal/index.ts';

interface RunnerSpec {
  readonly mode: 'today' | 'core';
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  readonly cwd: string;
  readonly args: readonly string[];
  readonly outVfsPath?: string;
  readonly outHostPath?: string;
}

const spec = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as RunnerSpec;
const nodeProcess = process;

installMemoryFs();
patchPromiseForNextTick();

// Seed `NodeProcess` with a real stdin MessagePort and deliver `{ kind: 'stdin:eof' }` so
// in-process `process.stdin` sees EOF identically to `runInNode`'s `child.stdin.end()`.
const stdinCh = new MessageChannel();
const ipcCh = new MessageChannel();
installNodeProcessShim({
  pid: 2,
  ppid: 1,
  argv: ['node', spec.entry, ...spec.args],
  env: {},
  cwd: spec.cwd,
  stdio: {
    stdout: { write: (bytes: Uint8Array) => writeSync(1, bytes) },
    stderr: { write: (bytes: Uint8Array) => writeSync(2, bytes) },
    stdin: stdinCh.port1,
    ipc: ipcCh.port1,
  },
});
// Unref ports so idle event loop drains via `process.on('exit')` just like live Node.
(stdinCh.port1 as unknown as { unref?: () => void }).unref?.();
(stdinCh.port2 as unknown as { unref?: () => void }).unref?.();
(ipcCh.port1 as unknown as { unref?: () => void }).unref?.();
(ipcCh.port2 as unknown as { unref?: () => void }).unref?.();

registerNetBuiltins();

const vfs = syncMirror();
vfs.mkdirSync(spec.cwd, { recursive: true });
for (const [abs, b64] of Object.entries(spec.files)) {
  vfs.mkdirSync(abs.slice(0, abs.lastIndexOf('/')) || '/', { recursive: true });
  vfs.writeFileSync(abs, Buffer.from(b64, 'base64'));
}
setProcessCwd(spec.cwd);
refreshRuntimeJsProcessBuiltin();

const root = spec.entry.slice(0, spec.entry.lastIndexOf('/')) || '/';
const main = `${root}/[main].cjs`;

let loader: ReturnType<typeof createModuleLoader>;
if (spec.mode === 'core') {
  const bindings = coreBindings();
  const core = createNodeStreamCore(bindings.internalBinding, bindings.bind, globalThis.process);
  const over = new Map<string, Record<string, unknown>>();
  for (const [id, m] of [
    ['stream', core('stream') as Record<string, unknown>],
    ['stream/promises', core('stream/promises') as Record<string, unknown>],
  ] as const) {
    over.set(id, m);
    over.set(`node:${id}`, m);
  }
  loader = createModuleLoaderWithBuiltinOverrides(vfs, { cwd: root }, over);
} else {
  loader = createModuleLoader(vfs, { cwd: root });
}

globalThis.Buffer = (loader.require('buffer', main) as { Buffer: typeof Buffer }).Buffer;

const riftyProcess = loader.require('process', main) as NodeJS.Process & Record<string, unknown>;

const dumpOut = (): void => {
  if (!spec.outVfsPath || !spec.outHostPath) return;
  try {
    writeFileSync(spec.outHostPath, vfs.readFileBytesSync(spec.outVfsPath));
  } catch {}
};

let finished = false;
const finish = (code: number): void => {
  finished = true;
  dumpOut();
  nodeProcess.exit(code);
};
const onFatal = (outcome: { kind: string; signal?: { exitCode: number }; error?: unknown }) => {
  if (outcome.kind === 'handled') return;
  if (outcome.kind === 'exited') return finish(outcome.signal?.exitCode ?? 1);
  finish(life.terminateFatal(outcome.error, riftyProcess)?.exitCode ?? 1);
};
nodeProcess.on('uncaughtException', (error) =>
  life.isRiftyProcessExit(error)
    ? finish(error.exitCode)
    : life.takeUndispatchedRethrow(error)
      ? onFatal({ kind: 'unhandled', error })
      : onFatal(life.dispatchUncaughtException(error, 'uncaughtException', riftyProcess)),
);
nodeProcess.on('unhandledRejection', (reason, promise) =>
  life.isRiftyProcessExit(reason)
    ? finish(reason.exitCode)
    : onFatal(life.dispatchUnhandledRejection(reason, promise, riftyProcess)),
);
nodeProcess.on('beforeExit', () => {
  riftyProcess.emit('beforeExit', Number(riftyProcess.exitCode ?? 0));
});
nodeProcess.on('exit', () => {
  if (finished) {
    dumpOut();
    return;
  }
  try {
    riftyProcess.exit();
  } catch (signal) {
    if (!life.isRiftyProcessExit(signal)) throw signal;
    nodeProcess.exitCode = signal.exitCode;
  }
  dumpOut();
});

(globalThis as Record<string, unknown>).console = loader.require('console', main);
// Wait deterministically for `{ kind: 'stdin:eof' }` to be processed on `stdinCh.port1` before
// running the guest entry, matching `runInNode`'s `child.stdin.end()`.
const origStdinOnMessage = stdinCh.port1.onmessage;
stdinCh.port1.onmessage = (ev: MessageEvent): void => {
  origStdinOnMessage?.call(stdinCh.port1, ev);
  stdinCh.port1.close();
  stdinCh.port2.close();
  ipcCh.port1.close();
  ipcCh.port2.close();
  loader.require(spec.entry, main);
};
(stdinCh.port1 as unknown as { ref?: () => void }).ref?.();
stdinCh.port2.postMessage({ kind: 'stdin:eof' });
