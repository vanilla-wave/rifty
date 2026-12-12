/**
 * Guest bundle entry (ADR-0557 §4): one rifty runtime in one isolate, one
 * `node -e` run. Lifecycle = the kernel's run-to-completion child:
 * `runNodeEntry({kind:'eval'})` → `awaitDrain` → natural exit (`'exit'`, then
 * `status`); a `RIFTY_PROCESS_EXIT` carries its code, any other throw is stderr + 1.
 */
// First, after the injected shim and before every runtime module: Node's URL, which runtime
// modules capture at their load (ADR-0590). Its own group: the formatter keeps it first.
import './node-url/install.ts';

import {
  NotImplementedError,
  bindNodeEventTarget,
  bindNodeEventTargetSymbols,
  installTransferGuard,
  loadBuiltin,
  markTransferMode,
  primordials,
} from '@riftydev/io';
import { awaitDrain, registerBuiltin } from '@riftydev/runtime-js';
import nodeBuffer, { Buffer } from '@riftydev/runtime-js/builtins/buffer';
import nodeConsole from '@riftydev/runtime-js/builtins/console';
import { FileHandle, kRef, kUnref } from '@riftydev/runtime-js/builtins/fs';
import { runNodeEntry } from '@riftydev/runtime-js/builtins/node-entry';
import {
  installProcessGlobals,
  riftyProcess,
  setProcessCwd,
} from '@riftydev/runtime-js/builtins/process';
import {
  installTimerGlobals,
  queueIoCompletion,
  setImmediate,
} from '@riftydev/runtime-js/builtins/timers';
import {
  beginNodeProcessNaturalExit,
  bindNodeAborted,
  describeReceived,
  executeFileHandleDefaultTransfer,
  fatalReportText,
  fatalStatusAfterReport,
  handleRealmUncaughtError,
  handleRealmUnhandledRejection,
  inspect,
  installNodeFatalReport,
  installRealmStackHook,
  installWebAssemblyHold,
  invalidArgTypeMessage,
  isFileHandleBrand,
  isNodeProcessExiting,
  isUnmodifiedIdleOpenFileHandle,
  maskSource,
  proxyIdentity,
  readNodeProcessTerminal,
  setDefaultProcessOutputSink,
  setFileBackedBlobScope,
  terminateNodeProcess,
} from '@riftydev/runtime-js/internal';
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { type Vfs, syncMirror } from '@riftydev/vfs';
import {
  LayeredFsSync,
  MemoryFsSync,
  installMemoryFs,
  setSyncMirror,
  syncStore,
} from '@riftydev/vfs/internal';
import { GUEST_DIRS, NATURAL_EXIT, UNCOPYABLE_REJECTION } from '../contract.ts';
import { FsSnapshotError, type SnapshotOptions, restoreFs, snapshotFs } from '../snapshot.ts';
import { decodeLayeredState, templateIndex, writeLayeredState } from '../template-layer.ts';
import { type PortGlobals, createChildProcess, createWorkerThreads } from './ceiling-threads.ts';
import type { Base } from './egress-gaps.ts';
import { createHttp } from './egress-http.ts';
import { createNet } from './egress-net.ts';
import { bridge } from './host-bridge.ts';
import { installHostModule, settleHostCall } from './host-module.ts';
import { bindNotImplemented } from './loud.ts';
import { createBlobClasses } from './node-blob/bindings.ts';
// Evaluated before every runtime module: the build injects it first (scripts/build-runtime.mjs).
import { asFileBacked } from './node-blob/byte-store.ts';
import { TextDecoder, TextEncoder, bindEncodingRuntime } from './node-encoding.ts';
import { bindErrorsRuntime } from './node-errors.ts';
import { createEventClasses } from './node-event-target/bindings.ts';
import { bindTransferMode } from './node-internal.ts';
import { Duplex, Readable, createStreamCore, loadZlib } from './node-streams.ts';
import { bindUrlRuntime, nodeUrl } from './node-url/bindings.ts';
import * as nodeValidators from './node-validators.ts';
import { gatePlatformTasks } from './platform-tasks.ts';
import { refuseStdinRead } from './stdin-fd.ts';
import { installStdioStreams, writeToHost } from './stdio-streams.ts';
import { defineStreamMembers } from './stream-members.ts';
import { installStructuredClone } from './structured-clone/install.ts';
import {
  bindEventClasses,
  fireTimer,
  installCeilingGlobals,
  isWasmMemoryBuffer,
  onSettled,
  setUncaughtHandler,
  writeHost,
} from './web-shim.ts';

bindTransferMode(markTransferMode);
bindNotImplemented(NotImplementedError);
bindEncodingRuntime({ inspect, invalidArgTypeMessage });
// Node's URL and its error texts load before the runtime (ADR-0590); these they read at use.
bindErrorsRuntime({ inspect, describeReceived });

const CWD = '/workspace';
// The realm's FS exists from load, so a restore before `run` is the tree `run` sees (ADR-0567 §6).
installMemoryFs();
// The store under the realm's link view: a snapshot keeps a link as a link (ADR-0596).
const guestFs = syncStore() as MemoryFsSync;
for (const dir of GUEST_DIRS) guestFs.mkdirSync(dir, { recursive: true });
/** The realm's FS once a layered state replaced it (`restoreLayered`). */
let layeredFs: LayeredFsSync | undefined;
/** Guest code has started in this realm: no restore from here on. */
let started = false;
/** A restore failed after it began writing: the FS is partial, the isolate is done (ADR-0567 §6). */
let broken = false;
/** Codes `restoreFs` throws before it writes anything (and option `TypeError`s). */
const BEFORE_WRITING = new Set([
  'ERR_FS_SNAPSHOT_TOO_LARGE',
  'ERR_FS_SNAPSHOT_CORRUPT',
  'ERR_FS_SNAPSHOT_VERSION',
  'ERR_FS_SNAPSHOT_TEMPLATE',
]);

function refuseIfBroken(): void {
  if (broken)
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_INCOMPLETE',
      'a restore failed while writing; dispose this isolate',
    );
}
/**
 * Builtin modules `node -e` exposes as lazy globals (Node v24.16.0
 * `Object.getOwnPropertyNames(globalThis)` getters under `[eval]`); `process`
 * is already the global. A read requires the module, a write replaces it.
 */
const EVAL_BUILTIN_GLOBALS = [
  'assert',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'domain',
  'events',
  'fs',
  'http',
  'http2',
  'https',
  'inspector',
  'net',
  'node:sea',
  'node:sqlite',
  'node:test',
  'os',
  'path',
  'perf_hooks',
  'punycode',
  'querystring',
  'readline',
  'repl',
  'stream',
  'string_decoder',
  'sys',
  'timers',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
];

function installEvalBuiltinGlobals(): void {
  const loader = createModuleLoader(syncMirror(), { cwd: CWD });
  // node:crypto captured `subtle` at load from a webcrypto without it: name the gap.
  const cryptoModule = loader.require('crypto', `${CWD}/[eval]`) as Record<string, unknown>;
  if (cryptoModule.subtle === undefined) {
    Object.defineProperty(cryptoModule, 'subtle', {
      get: () => (cryptoModule.webcrypto as { subtle: unknown }).subtle,
      configurable: true,
      enumerable: true,
    });
  }
  for (const name of EVAL_BUILTIN_GLOBALS) {
    const replace = (value: unknown): void => {
      Object.defineProperty(globalThis, name, {
        value,
        writable: true,
        configurable: true,
        enumerable: false,
      });
    };
    Object.defineProperty(globalThis, name, {
      get() {
        const value = loader.require(name, `${CWD}/[eval]`);
        replace(value);
        return value;
      },
      set: replace,
      configurable: true,
      enumerable: false,
    });
  }
}
/**
 * V8 messages by which Node 24 re-runs `-e` input with ESM syntax as a module
 * (detect-module). rifty's eval is CommonJS-only (backlog
 * runtime-js/node-cli-esm-eval-context): name the gap instead of a SyntaxError
 * Node would not raise.
 */
const ESM_SYNTAX: readonly string[] = [
  'Cannot use import statement outside a module',
  'await is only valid in async functions and the top level bodies of modules',
  "Unexpected token 'export'",
  "Cannot use 'import.meta' outside a module",
];
/**
 * Node-shaped, network use a named gap (ADR-0557 §6, 2026-11-24). Built on the
 * first `require` of any of them, once per realm: `https.Agent` extends this
 * realm's `http.Agent`, `http.Server` its `net.Server`.
 */
const EGRESS_MODULES = ['http', 'https', 'net'] as const;
/** Built in `setUp`: `process.stdout` is a `net.Socket`. */
let net: Record<string, unknown>;
let egress: Record<(typeof EGRESS_MODULES)[number], Record<string, unknown>> | undefined;
function egressModule(name: (typeof EGRESS_MODULES)[number]): Record<string, unknown> {
  egress ??= { net, ...createHttp(net.Server as Base) };
  return egress[name];
}
/**
 * Node-shaped, the host's missing processes and workers a named gap at use
 * (ADR-0557 §6, 2026-11-24). Built on first `require`, once per realm.
 */
const HOST_GAP_MODULES = {
  child_process: createChildProcess,
  worker_threads: () => createWorkerThreads(portGlobals),
} as const;
const hostGap: Partial<Record<keyof typeof HOST_GAP_MODULES, Record<string, unknown>>> =
  Object.create(null);
/** The guest's own `MessagePort`/`MessageChannel`/`BroadcastChannel`, taken before guest code. */
let portGlobals: PortGlobals;

/**
 * The run's status, as this realm's runtime reports it (ADR-0557 §6).
 *
 * This realm is the guest's: every lookup here can be poisoned, so nothing it
 * returns is authority. The child validates the number in its own realm and
 * treats anything else (a throw, a garbage value) as a failed run, exit 1, with
 * no text of its own; a hang is the deadline's. What a guest can reach is
 * therefore its own status and its own text, never the consumer's view of the
 * host.
 */
function settle(caught: unknown): number {
  // The runtime's own terminal for this process; its `exitCode` is already
  // clamped by the runtime (`toUint8ExitCode`). A lookalike the guest threw is
  // not it, so a thrown `{code:'RIFTY_PROCESS_EXIT'}` cannot pick a status.
  try {
    const terminal = readNodeProcessTerminal(riftyProcess);
    if (terminal !== null) {
      const code = terminal.exitCode;
      // A primitive is all this realm hands over: the child judges its range.
      if (typeof code === 'number') return code;
    }
  } catch {
    // A broken lifecycle read is a failed run, not an exit.
  }
  try {
    return fatalStatusAfterReport(() => writeDiagnostic(esmGapOf(caught) ?? caught));
  } catch {
    return 1;
  }
}

/**
 * Node runs `-e` input with ESM syntax as a module; this host evaluates
 * CommonJS, so V8's syntax error means the declared gap. Total: a poisoned
 * `message` or `instanceof` leaves the original error.
 */
function esmGapOf(caught: unknown): Error | null {
  try {
    // A guest's accessor is not run (its effects would be the status's); V8's `message` is data.
    for (let at: object | null = caught as object; at !== null; ) {
      const own = primordials.ObjectGetOwnPropertyDescriptor(at, 'message');
      if (own?.get !== undefined) return null;
      at = own === undefined ? primordials.ObjectGetPrototypeOf(at) : null;
    }
    const message = (caught as SyntaxError).message;
    if (typeof message !== 'string') return null;
    if (!ESM_SYNTAX.some((m) => message.includes(m))) return null;
    return new NotImplementedError(
      'isolate-host.node-eval-esm',
      'Node runs -e input with ESM syntax as a module; this host evaluates CommonJS only — use require()',
    );
  } catch {
    return null;
  }
}

/** Write the guest's error as the runtime's fatal report (`fatalReportText`); never throws. */
function writeDiagnostic(error: unknown): void {
  try {
    writeHost(2, fatalReportText(error));
  } catch {
    // The guest broke its own diagnostic: nothing is written, the status still crosses.
  }
}

/**
 * The run's phase, one state for every consumer: `natural` once the drain settled
 * with no terminal and `'exit'` was emitted (Node still runs what its listeners
 * queued, rejections included, and reads the status after: `status`); `ended` once
 * the run's status is out. Past `running` no timer fires; past `natural` nothing the
 * host still delivers (`deliveries`) runs — `runCode` disposes the isolate at the
 * result, a sandbox captures its state after it (ADR-0568 §3).
 */
let phase: 'running' | 'natural' | 'ended' = 'running';
/** No rejection was delivered since the last `status` call at a natural exit. */
let quiet = false;
/** A natural end's `'exit'` listeners returned: no host call starts any more (ADR-0591 §9). */
let callsClosed = false;

/**
 * The run still starts host calls: before its first `exit()` or fatal, or in a natural end's
 * `'exit'` listeners (Node runs I/O started there; it never completes).
 */
function callsOpen(): boolean {
  if (callsClosed) return false;
  if (phase === 'natural') return readNodeProcessTerminal(riftyProcess) === null;
  return phase === 'running' && !isNodeProcessExiting(riftyProcess);
}

/** Whether the runtime took an uncaught error; its own throw there is no claim: the run still fails. */
function claimedUncaught(error: unknown): boolean {
  try {
    // Past the drain a value thrown with no terminal is the guest's own, exit-shaped or not.
    return handleRealmUncaughtError(
      error,
      phase === 'natural' && readNodeProcessTerminal(riftyProcess) === null,
    );
  } catch {
    return false;
  }
}

/**
 * An uncaught error the runtime did not claim (no eval lifecycle): Node's fatal
 * exit. The status rides the run's own return value, so this only reports the
 * text and lets the drain end the run.
 */
function fatal(error: unknown): void {
  // After an explicit exit() Node prints nothing more (its output drop, above).
  if (readNodeProcessTerminal(riftyProcess) === null)
    fatalStatusAfterReport(() => writeDiagnostic(error));
  // Node's fatal handler: `exitCode ?? 1`, no second `'exit'`.
  terminateNodeProcess(riftyProcess, 1);
}

/**
 * One run of the runtime: `launch` starts the entry, then the drain and the
 * natural `exit()`, as `node` does. Resolves with the status, a primitive only.
 * A file's drain runs from launch (`drainFromLaunch`): an ES module entry's evaluation
 * is no handle of Node's loop (ADR-0594), so an `exit()` or a fatal while it awaits ends
 * the run, and a drained loop with it unsettled is the natural exit that reports it (13).
 */
function runToExit(
  launch: () => Promise<void>,
  drainFromLaunch = false,
): Promise<number | typeof NATURAL_EXIT> {
  refuseIfBroken();
  started = true;
  // Resolved with a primitive only, so resolving it does no lookup the guest
  // can poison (the thenable check runs only for objects). The child judges
  // the number in its own realm (ADR-0557 §6).
  return new Promise<number | typeof NATURAL_EXIT>((resolve) => {
    // The entry and the drain both end the run; the first one does.
    let over = false;
    const finish = (caught: unknown): void => {
      if (over) return;
      over = true;
      if (phase === 'running') phase = 'ended';
      resolve(settle(caught));
    };
    const drain = (): void =>
      onSettled(
        awaitDrain({ capMs: Number.POSITIVE_INFINITY }),
        () => {
          if (over) return;
          over = true;
          try {
            // Node's natural exit: `'exit'` behind `_exiting`; the status is read
            // later (`status`), by the runtime's own terminate, never `exit()`.
            phase = 'natural';
            try {
              beginNodeProcessNaturalExit(riftyProcess);
            } finally {
              callsClosed = true;
            }
            resolve(NATURAL_EXIT);
          } catch (caught) {
            // Node: an uncaught exception; a handled one ends the process with no drain.
            const signal = claimedUncaught(caught) ? endNaturally() : caught;
            phase = 'ended';
            resolve(settle(signal));
          }
        },
        finish,
      );
    try {
      setUp();
      const entry = launch();
      // Guest code has run from here: no `await`, which looks up the guest's
      // `constructor`/`then` (`onSettled`).
      if (!drainFromLaunch) {
        onSettled(entry, drain, finish);
        return;
      }
      onSettled(entry, () => {}, finish);
      drain();
    } catch (caught) {
      finish(caught);
    }
  });
}

/**
 * A natural exit's status, asked by the host as its own task until it is one: isolated-vm
 * reports a task's unhandled rejections after it ends, so the first call and every call
 * a rejection delivery preceded answer `NATURAL_EXIT` — the reports before this call
 * then reach `rejection` before the next. Then Node's status: `exitCode ?? 0`, or the
 * terminal an `exit()` or a fatal there already took. Outside a natural exit: 1.
 */
function status(): number | typeof NATURAL_EXIT {
  if (phase !== 'natural') return 1;
  if (!quiet) {
    quiet = true;
    return NATURAL_EXIT;
  }
  phase = 'ended';
  return settle(endNaturally());
}

/** The terminal a natural exit ends with: one already taken, else `exitCode ?? 0`. */
function endNaturally(): unknown {
  try {
    return terminateNodeProcess(riftyProcess, 0);
  } catch (signal) {
    return signal;
  }
}

function run(source: string): Promise<number | typeof NATURAL_EXIT> {
  return runToExit(() => {
    // `node -e` only: a file's realm has no builtin-module globals.
    installEvalBuiltinGlobals();
    return runNodeEntry({
      kind: 'eval',
      vfs: syncMirror(),
      cwd: CWD,
      source,
      print: false,
      explicitCommonJs: false,
    });
  });
}

/** `node <path> [args]` (ADR-0568): rifty's program entry over this realm's FS, CommonJS or ES module. */
function runFile(path: string, args: readonly string[]): Promise<number | typeof NATURAL_EXIT> {
  return runToExit(() => {
    const entryPath = resolvePosix(CWD, path);
    riftyProcess.argv = [riftyProcess.execPath, entryPath, ...args];
    return runNodeEntry({ vfs: syncMirror(), entryPath, cwd: CWD });
  }, true);
}

/** POSIX `path.resolve(base, p)` for an absolute `base`. */
function resolvePosix(base: string, p: string): string {
  const parts: string[] = [];
  for (const seg of `${p.startsWith('/') ? '' : base}/${p}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join('/')}`;
}

/** Installs the runtime for one run; before any guest code. */
function setUp(): void {
  // The isolate host prints Node's fatal report (ADR-0571).
  installNodeFatalReport();
  installRealmStackHook();
  installProcessGlobals();
  installTimerGlobals();
  installProxyIdentity();
  installHostModule(bridge.functions ?? [], callsOpen);
  // The Buffer pool slab is untransferable, as Node's (`b.buffer.transfer()` throws).
  installTransferGuard();
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
  // Node writes nothing after exit(); work this realm already queued still runs
  // (backlog runtime-js/node-eval-work-queued-at-exit-runs), its output is dropped.
  setDefaultProcessOutputSink((fd, bytes) => {
    writeToHost(riftyProcess, fd, bytes);
  });
  // Node's global console is `require('console')`: util.format over process.stdout/stderr.
  (globalThis as { console?: unknown }).console = nodeConsole;
  setUncaughtHandler((error) => {
    // Work a natural exit's 'exit' listeners queued: Node's fatal ends the process there too
    // (`exitCode ?? 1`, no `[eval]:1` header here; backlog
    // distribution/isolate-host-natural-exit-listener-queued-work); after a terminal
    // (an `exit()` there throws its signal) nothing.
    if (phase === 'natural' && readNodeProcessTerminal(riftyProcess) !== null) return;
    if (!claimedUncaught(error)) fatal(error);
  });
  for (const name of EGRESS_MODULES) registerBuiltin(name, () => egressModule(name));
  for (const name of Object.keys(HOST_GAP_MODULES) as (keyof typeof HOST_GAP_MODULES)[])
    registerBuiltin(name, () => {
      hostGap[name] ??= HOST_GAP_MODULES[name]();
      return hostGap[name];
    });
  installCeilingGlobals();
  // Browser hosts' hold (ADR-0529) on the one host-async Node surface here: async WebAssembly.
  if (typeof WebAssembly !== 'undefined')
    installWebAssemblyHold({ Function, WebAssembly }, () => isNodeProcessExiting(riftyProcess));
  gatePlatformTasks(riftyProcess);
  setFileBackedBlobScope(asFileBacked);
  const { webidl, blob, file } = installBlobGlobals();
  bindUrlRuntime({
    inspect,
    querystring: () => loadBuiltin('querystring') as never,
    blob,
  });
  // Node's EventTarget/Event/CustomEvent/AbortController/AbortSignal (ADR-0579), over the same
  // `internal/webidl` as `Blob`, as in Node.
  const events = createEventClasses(webidl);
  bindEventClasses(events);
  // Node's `structuredClone` (ADR-0598), over the same `internal/webidl` and Node's own classes.
  installStructuredClone(
    {
      webidl,
      blob,
      file,
      url: nodeUrl,
      abortController: events.abortController,
      eventTarget: events.eventTarget,
      fsPromises: { FileHandle },
      fileHandleProto: FileHandle.prototype,
      encoding: { TextDecoder, TextEncoder },
      validators: nodeValidators,
      streamsReadable: () => Readable,
    },
    riftyProcess.env,
    {
      isBrand: isFileHandleBrand,
      isUnmodifiedIdleOpen: isUnmodifiedIdleOpenFileHandle,
      executeDefaultTransfer: executeFileHandleDefaultTransfer,
    },
    isWasmMemoryBuffer,
  );
  // Node's `util.aborted` (`internal/abort_controller`), over these classes.
  bindNodeAborted(
    events.abortController.aborted as (signal: unknown, resource: unknown) => Promise<unknown>,
  );
  // The runtime's own abort listeners (`events.addAbortListener`) resist stopPropagation, as Node's.
  bindNodeEventTargetSymbols({
    kResistStopPropagation: events.eventTarget.kResistStopPropagation as symbol,
  });
  // Node's `events` reads its `internal/event_target` (statics on an EventTarget, `once`/`on`/
  // `addAbortListener` with `kResistStopPropagation`): this one, before any read.
  bindNodeEventTarget(events.eventTarget as unknown as Parameters<typeof bindNodeEventTarget>[0]);
  const g = globalThis as unknown as PortGlobals;
  portGlobals = {
    MessagePort: g.MessagePort,
    MessageChannel: g.MessageChannel,
    BroadcastChannel: g.BroadcastChannel,
  };
  setProcessCwd(CWD);
  // Last: the core captures what the host installed above.
  const streamPromises = createStreamCore(
    events.eventTarget,
    {
      work: (run) => {
        setImmediate(run);
      },
      completion: (run) => {
        queueIoCompletion(run);
      },
    },
    { FileHandle, kRef, kUnref },
  );
  registerBuiltin('stream/promises', () => streamPromises);
  // Node's lib/zlib.js on the core and the wasm engine (ADR-0573), evaluated at the first require.
  registerBuiltin('zlib', loadZlib);
  net = createNet();
  installStdioStreams(riftyProcess, {
    Duplex,
    Socket: net.Socket,
    Buffer,
    completion: (run) => {
      queueIoCompletion(run);
    },
  });
  defineStreamMembers(riftyProcess, { Readable });
  refuseStdinRead(riftyProcess);
}

/**
 * rifty's record of the Proxies this realm makes (`proxyIdentity`), in every run: the host-value codec
 * tells a guest's Proxy by it before any trap runs (ADR-0591 §5). `Proxy` and `Proxy.revocable` are
 * wrappers from here on, their source text the natives' (`installToStringMask`).
 */
function installProxyIdentity(): void {
  const NativeProxy = Proxy;
  const nativeRevocable = Proxy.revocable;
  proxyIdentity();
  maskSource(globalThis.Proxy, NativeProxy);
  maskSource(NativeProxy.revocable, nativeRevocable);
}

/**
 * Node's `Blob`/`File` (ADR-0578): loaded with the runtime (their Node sources need its inspect,
 * timers and codec), globals before guest code; `buffer.Blob`/`buffer.File`, which `buffer.ts`
 * read at load (`undefined` here), bound to the same classes.
 */
function installBlobGlobals(): Pick<
  ReturnType<typeof createBlobClasses>,
  'webidl' | 'blob' | 'file'
> {
  const { Blob, File, webidl, blob, file } = createBlobClasses();
  for (const [name, value] of [
    ['Blob', Blob],
    ['File', File],
  ] as const) {
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: false,
    });
    nodeBuffer[name] = value;
  }
  return { webidl, blob, file };
}

/** A rejection isolated-vm found unhandled after the microtask checkpoint (a copy of the reason). */
function unhandledRejection(copied: unknown): void {
  // A reason isolated-vm could not copy out (function-bearing object, symbol): Node
  // still fails the run; the reason itself is lost (compat ⚠️).
  const reason =
    copied === UNCOPYABLE_REJECTION
      ? new Error(
          'isolate-host: an unhandled rejection reason that cannot be copied out of the isolate',
        )
      : copied;
  if (!handleRealmUnhandledRejection(reason, undefined)) fatal(reason);
}

/**
 * Every way the host calls into the guest: launch (`run`, `runFile`, `status`), state
 * (`snapshot`, `restore`) and deliveries to a live process (`fire` a timer,
 * `rejection`). A delivery goes through this one gate (`phase`): Node fires no timer
 * after `'exit'`, but still processes a natural exit's rejections; once the run's status
 * is out the process is gone, so nothing runs — `runCode` disposes the isolate there, a
 * sandbox captures its state after it (ADR-0568 §3). One argument each: no spread
 * through the guest's iterators.
 */
const deliveries = {
  fire: (id: number): void => {
    if (phase === 'running') fireTimer(id);
  },
  rejection: (reason: unknown): void => {
    // A natural exit's terminal (an `exit()` or a fatal there) ends the process too.
    if (
      phase === 'ended' ||
      (phase === 'natural' && readNodeProcessTerminal(riftyProcess) !== null)
    )
      return;
    quiet = false;
    unhandledRejection(reason);
  },
  // A result reaches a running process only: past it Node's request never completes.
  settle: (id: number, ok: boolean, value: unknown): void => {
    if (phase === 'running') settleHostCall(id, ok, value);
  },
};

/** The realm's whole FS; whenever no guest code runs. After guest code ran, the result is guest-authored. */
function snapshot(options: SnapshotOptions): Uint8Array {
  refuseIfBroken();
  if (layeredFs !== undefined) return writeLayeredState(layeredFs, options);
  return snapshotFs(guestFs, options);
}

/** Replace the realm's FS; only in a fresh isolate (module cache, fds and cwd would keep the old tree). */
function restore(bytes: Uint8Array, options: SnapshotOptions): void {
  refuseIfBroken();
  if (started)
    throw new FsSnapshotError('ERR_FS_SNAPSHOT_NOT_FRESH', 'restore runs only before guest code');
  // The realm's FS is the layer now: these files would be restored where nothing reads.
  if (layeredFs !== undefined)
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_NOT_FRESH',
      'restore runs only before restoreLayered',
    );
  try {
    restoreFs(guestFs, bytes, options);
  } catch (error) {
    const refusedFirst =
      error instanceof TypeError ||
      (error instanceof FsSnapshotError && BEFORE_WRITING.has(error.code));
    if (!refusedFirst) broken = true;
    throw error;
  }
}

/**
 * Make the realm's only FS a sandbox over a template (ADR-0572 §3): `pack` its layer, `bytes`
 * its layered state. Only in a fresh isolate; a refusal leaves the realm's FS as it was.
 */
function restoreLayered(pack: ArrayBuffer, bytes: Uint8Array, options: SnapshotOptions): void {
  refuseIfBroken();
  if (started)
    throw new FsSnapshotError('ERR_FS_SNAPSHOT_NOT_FRESH', 'restore runs only before guest code');
  const fs = decodeLayeredState(
    { LayeredFsSync, MemoryFsSync },
    templateIndex(new Uint8Array(pack)),
    bytes,
    options,
  );
  // The async side is read by `fs.createReadStream` alone, for this one method: as without a template.
  const readable = { openReadable: fs.openReadable.bind(fs) } as Pick<Vfs, 'openReadable'>;
  setSyncMirror(fs, { async: readable as Vfs });
  layeredFs = fs;
}

Object.defineProperty(globalThis, '__riftyGuest', {
  value: Object.freeze({
    run,
    runFile,
    status,
    snapshot,
    restore,
    restoreLayered,
    fire: deliveries.fire,
    rejection: deliveries.rejection,
    settle: deliveries.settle,
  }),
  configurable: true,
});
