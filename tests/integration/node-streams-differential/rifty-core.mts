// The differential's rifty column: the generated core over rifty's bindings
// (io streams/node/bindings.ts, the product bindings) with rifty's modules in this Node process —
// memory VFS with its async surface as the hosts install it, rifty's module loader, rifty's bare
// `Buffer`. A program's `stream`, `stream/promises` and `fs` (its stream classes) get that core.
// `process` and `console` are rifty's (below); what stays this Node process's: see «stays Node's».
// usage: node --import tsx rifty-core.mts SPEC.json   (SPEC: RiftySpec below)
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

interface VfsDirent {
  readonly name: string;
  readonly isDirectory: boolean;
}
interface RiftySpec {
  /** Files by absolute VFS path, base64. */
  readonly files: Readonly<Record<string, string>>;
  /** The entry's absolute VFS path; the loader's cwd is its directory. */
  readonly entry: string;
  /** The process cwd. */
  readonly cwd: string;
  /** At exit, every file under `cwd` but `node_modules`, base64 JSON, to this host path. */
  readonly dump?: string;
  /** The entry's arguments (`process.argv` after the entry). */
  readonly args: readonly string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const spec = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as RiftySpec;
/** This Node process (the global `process` is rifty's once installed below). */
const nodeProcess = process;
const load = (p: string) => import(pathToFileURL(join(repo, p)).href);
const { syncMirror } = await load('packages/vfs/src/index.ts');
const { installMemoryFs } = await load('packages/vfs/src/internal/index.ts');
const { installProcessGlobals, setProcessCwd } = await load(
  'packages/runtime-js/src/builtins/process.ts',
);
const { refreshRuntimeJsProcessBuiltin } = await load('packages/runtime-js/src/builtins/index.ts');
const { createModuleLoader, createModuleLoaderWithBuiltinOverrides } = await load(
  'packages/runtime-js/src/module-loader/loader.ts',
);
const { installAbortSignalPatch } = await load('packages/io/src/index.ts');
const { coreBindings } = await load('packages/io/src/streams/node/bindings.ts');
const { default: createNodeStreamCore } = await load(
  'packages/io/src/streams/node/generated/node-streams.js',
);
const { fsWithCoreStreams } = createRequire(import.meta.url)('./fs-facade.cjs');

installMemoryFs();
// The hosts' own process setup (REPL Worker `worker-entry.ts`, isolate guest `entry.ts`): rifty's
// `process` as the realm global and `Promise.prototype.then` patched for nextTick order.
installProcessGlobals();
installAbortSignalPatch();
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
const base = createModuleLoader(vfs, { cwd: root });
const fsRifty = base.require('fs', main);
// As a host creates it: after its own setup, before guest code, over its process.
const bindings = coreBindings();
const core = createNodeStreamCore(bindings.internalBinding, bindings.bind, globalThis.process);
const over = new Map<string, unknown>();
for (const [id, m] of [
  ['stream', core('stream')],
  ['stream/promises', core('stream/promises')],
  ['fs', fsWithCoreStreams(fsRifty, core('internal/fs/streams'))],
] as const) {
  over.set(id, m);
  over.set(`node:${id}`, m);
}
const loader = createModuleLoaderWithBuiltinOverrides(vfs, { cwd: root }, over);
// A bare `Buffer` is rifty's, as every host installs it (installBundleLocalBuffer).
globalThis.Buffer = loader.require('buffer', main).Buffer;

// The guest may leave intrinsics replaced (p1); the dump at exit runs on the pristine ones.
const INTRINSICS = [
  Array,
  Array.prototype,
  Function.prototype,
  Promise.prototype,
  String.prototype,
  Map.prototype,
  Set.prototype,
  Object.getPrototypeOf(Uint8Array.prototype),
  TextEncoder.prototype,
  RegExp.prototype,
  ArrayBuffer,
  Symbol,
  Number,
  Math,
  JSON,
  Object,
  Reflect,
  globalThis,
];
const pristine = INTRINSICS.map((o) => Object.getOwnPropertyDescriptors(o));
const { defineProperty } = Reflect;
const restoreIntrinsics = (): void => {
  for (let i = 0; i < INTRINSICS.length; i++)
    for (const key of Reflect.ownKeys(pristine[i] as object))
      defineProperty(
        INTRINSICS[i] as object,
        key,
        (pristine[i] as PropertyDescriptorMap)[key as string] as PropertyDescriptor,
      );
};
if (spec.dump !== undefined) {
  const dump = spec.dump;
  nodeProcess.on('exit', () => {
    restoreIntrinsics();
    const out: Record<string, string> = {};
    const walk = (abs: string, rel: string): void => {
      for (const { name, isDirectory } of vfs.readdirSync(abs) as VfsDirent[]) {
        const a = `${abs === '/' ? '' : abs}/${name}`;
        const r = rel ? `${rel}/${name}` : name;
        if (r === 'node_modules') continue;
        if (isDirectory) walk(a, r);
        else out[r] = Buffer.from(vfs.readFileBytesSync(a)).toString('base64');
      }
    };
    walk(spec.cwd, '');
    writeFileSync(dump, JSON.stringify(out));
  });
}
// One `process` for the program and the core: rifty's, the realm global (`installProcessGlobals`
// above), its `console` writing through it. Node's event loop drives
// the lifecycle, so the harness hands Node's uncaught errors, rejections, `beforeExit` and exit to
// rifty's lifecycle (`process-lifecycle-events.ts`) — rifty's listeners, its fatal report, its
// exit code. What stays Node's (8c re-proves each per host): the event loop, timers, microtasks, and
// the host globals the bindings capture from this realm — `AbortController`, `AbortSignal`,
// `EventTarget` (theirs), `ReadableStream`, `WritableStream`, `ByteLengthQueuingStrategy`,
// `CountQueuingStrategy`, `TextEncoder`, `Blob`, `SharedArrayBuffer`, `queueMicrotask`.
const riftyProcess = loader.require('process', main) as NodeJS.Process & Record<string, unknown>;
riftyProcess.argv.splice(1, riftyProcess.argv.length - 1, spec.entry, ...spec.args);
const life = await load('packages/runtime-js/src/builtins/process-lifecycle-events.ts');
// rifty's stdout/stderr bytes go to this process's fd 1/2 (a Worker's sink is its stdio port).
const { setDefaultProcessOutputSink } = await load(
  'packages/runtime-js/src/builtins/process-stdio-writer.ts',
);
setDefaultProcessOutputSink((fd: 1 | 2, bytes: Uint8Array) => writeSync(fd, bytes));
let finished = false;
const finish = (code: number): void => {
  finished = true;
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
    : // A tick's throw rifty dispatched itself comes here once more, marked: as in the hosts' trap
      // (`handleRealmUncaughtError`), no second dispatch.
      life.takeUndispatchedRethrow(error)
      ? onFatal({ kind: 'unhandled', error })
      : onFatal(life.dispatchUncaughtException(error, 'uncaughtException', riftyProcess)),
);
nodeProcess.on('unhandledRejection', (reason, promise) =>
  life.isRiftyProcessExit(reason)
    ? finish(reason.exitCode)
    : onFatal(life.dispatchUnhandledRejection(reason, promise, riftyProcess)),
);
nodeProcess.on('beforeExit', () => {
  riftyProcess.emit('beforeExit', riftyProcess.exitCode ?? 0);
});
nodeProcess.on('exit', () => {
  if (finished) return;
  try {
    riftyProcess.exit();
  } catch (signal) {
    if (!life.isRiftyProcessExit(signal)) throw signal;
    nodeProcess.exitCode = signal.exitCode;
  }
});
if (globalThis.process !== riftyProcess)
  throw new Error('rifty-core: process is not the installed one');
(globalThis as Record<string, unknown>).console = loader.require('console', main);
loader.require(spec.entry, main);
