/**
 * Guest bundle entry (ADR-0557 §4): one rifty runtime in one isolate, one
 * `node -e` run. Lifecycle = the kernel's run-to-completion child:
 * `runNodeEntry({kind:'eval'})` → `awaitDrain` → natural `exit()`; a
 * `RIFTY_PROCESS_EXIT` carries its code, any other throw is stderr + 1.
 */
import { NotImplementedError, bindNodeEventTarget, bindNodeEventTargetSymbols } from '@riftydev/io';
import { awaitDrain, registerBuiltin } from '@riftydev/runtime-js';
import nodeBuffer, { Buffer } from '@riftydev/runtime-js/builtins/buffer';
import nodeConsole from '@riftydev/runtime-js/builtins/console';
import { runNodeEntry } from '@riftydev/runtime-js/builtins/node-entry';
import {
  installProcessGlobals,
  riftyProcess,
  setProcessCwd,
} from '@riftydev/runtime-js/builtins/process';
import { installTimerGlobals } from '@riftydev/runtime-js/builtins/timers';
import {
  declareNoEsmLoader,
  fatalReportText,
  handleRealmUncaughtError,
  handleRealmUnhandledRejection,
  inspect,
  installNodeFatalReport,
  installRealmStackHook,
  installWebAssemblyHold,
  invalidArgTypeMessage,
  readNodeProcessTerminal,
  setDefaultProcessOutputSink,
} from '@riftydev/runtime-js/internal';
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { syncMirror } from '@riftydev/vfs';
import { type MemoryFsSync, installMemoryFs } from '@riftydev/vfs/internal';
import { GUEST_DIRS, UNCOPYABLE_REJECTION } from '../contract.ts';
import { FsSnapshotError, type SnapshotOptions, restoreFs, snapshotFs } from '../snapshot.ts';
import { type PortGlobals, createChildProcess, createWorkerThreads } from './ceiling-threads.ts';
import { createZlib } from './ceiling-zlib.ts';
import type { Base } from './egress-gaps.ts';
import { createHttp } from './egress-http.ts';
import { createNet } from './egress-net.ts';
import { bindNotImplemented } from './loud.ts';
import { createBlobClasses } from './node-blob/bindings.ts';
import { bindEncodingRuntime } from './node-encoding.ts';
import { createEventClasses } from './node-event-target/bindings.ts';
// Evaluated before every runtime module: the build injects it first (scripts/build-runtime.mjs).
import {
  bindEventClasses,
  bridge,
  fireTimer,
  installCeilingGlobals,
  onSettled,
  setUncaughtHandler,
  writeHost,
} from './web-shim.ts';

bindNotImplemented(NotImplementedError);
bindEncodingRuntime({ inspect, invalidArgTypeMessage });
// No ES module loader here (it needs `URL`, a ceiling): every ES module load throws this
// gap, and `require` is Node's with `--no-require-module` until one exists.
const esmGap = (): NotImplementedError =>
  new NotImplementedError(
    'isolate-host.esm',
    'ES modules need URL, absent in the rifty isolate host; use CommonJS require(), ADR-0568',
  );
declareNoEsmLoader(esmGap);

const CWD = '/workspace';
// The realm's FS exists from load, so a restore before `run` is the tree `run` sees (ADR-0567 §6).
installMemoryFs();
const guestFs = syncMirror() as MemoryFsSync;
for (const dir of GUEST_DIRS) guestFs.mkdirSync(dir, { recursive: true });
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
let egress: Record<(typeof EGRESS_MODULES)[number], Record<string, unknown>> | undefined;
function egressModule(name: (typeof EGRESS_MODULES)[number]): Record<string, unknown> {
  if (egress === undefined) {
    const net = createNet();
    egress = { net, ...createHttp(net.Server as Base) };
  }
  return egress[name];
}
/**
 * Node-shaped, the host's missing compression engine, processes and workers a
 * named gap at use (ADR-0557 §6, 2026-11-24). Built on first `require`, once per realm.
 */
const HOST_GAP_MODULES = {
  zlib: createZlib,
  child_process: createChildProcess,
  worker_threads: () => createWorkerThreads(portGlobals),
} as const;
const hostGap: Partial<Record<keyof typeof HOST_GAP_MODULES, Record<string, unknown>>> = {};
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
  writeDiagnostic(esmGapOf(caught) ?? caught);
  return 1;
}

/**
 * Node runs `-e` input with ESM syntax as a module; this host evaluates
 * CommonJS, so V8's syntax error means the declared gap. Total: a poisoned
 * `message` or `instanceof` leaves the original error.
 */
function esmGapOf(caught: unknown): Error | null {
  try {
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
 * with no terminal (Node still runs what its 'exit' listeners queue: their output
 * is kept, their throw reported); `ended` once the run's status is out without a
 * natural exit. Past `running` the process is gone for Node: nothing the host still
 * delivers (`deliveries`: a timer's expiry, an unhandled rejection) runs — `runCode` disposes the
 * isolate at the result, a sandbox captures its state after it (ADR-0568 §3).
 */
let phase: 'running' | 'natural' | 'ended' = 'running';

/** The runtime's own `process.exit`, captured before guest code can replace it. */
let nativeExit: () => void = () => {
  throw new Error('isolate-host guest: exit before the runtime was installed');
};

/**
 * An uncaught error the runtime did not claim (no eval lifecycle): Node's fatal
 * exit. The status rides the run's own return value, so this only reports the
 * text and lets the drain end the run.
 */
function fatal(error: unknown): void {
  // After an explicit exit() Node prints nothing more (its output drop, above).
  if (readNodeProcessTerminal(riftyProcess) === null) writeDiagnostic(error);
  nativeExit();
}

/**
 * One run of the runtime: `launch` starts the entry, then the drain and the
 * natural `exit()`, as `node` does. Resolves with the status, a primitive only.
 */
function runToExit(launch: () => Promise<void>): Promise<number> {
  refuseIfBroken();
  started = true;
  // Resolved with a primitive only, so resolving it does no lookup the guest
  // can poison (the thenable check runs only for objects). The child judges
  // the number in its own realm (ADR-0557 §6).
  return new Promise<number>((resolve) => {
    const finish = (caught: unknown): void => {
      if (phase === 'running') phase = 'ended';
      resolve(settle(caught));
    };
    try {
      setUp();
      const entry = launch();
      // Guest code has run from here: no `await`, which looks up the guest's
      // `constructor`/`then` (`onSettled`).
      onSettled(
        entry,
        () =>
          onSettled(
            awaitDrain({ capMs: Number.POSITIVE_INFINITY }),
            () => {
              try {
                // The runtime's own exit: a guest-replaced `process.exit` must
                // not change this run's status (Node's natural exit does not
                // call it either).
                phase = 'natural';
                nativeExit();
                throw new Error('isolate-host guest: process.exit() returned');
              } catch (caught) {
                finish(caught);
              }
            },
            finish,
          ),
        finish,
      );
    } catch (caught) {
      finish(caught);
    }
  });
}

function run(source: string): Promise<number> {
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

/**
 * `node <path> [args]` (ADR-0568): rifty's program entry over this realm's
 * FS. An ES module entry throws the declared gap (`declareNoEsmLoader`).
 */
function runFile(path: string, args: readonly string[]): Promise<number> {
  return runToExit(() => {
    const entryPath = resolvePosix(CWD, path);
    riftyProcess.argv = [riftyProcess.execPath, entryPath, ...args];
    return runNodeEntry({ vfs: syncMirror(), entryPath, cwd: CWD });
  });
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
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
  // Node writes nothing after exit(); work this realm already queued still runs
  // (backlog runtime-js/node-eval-work-queued-at-exit-runs), its output is dropped.
  // A natural exit is not one: Node still runs what its 'exit' listeners queue.
  setDefaultProcessOutputSink((fd, bytes) => {
    if (phase === 'natural' || readNodeProcessTerminal(riftyProcess) === null)
      bridge.write(fd, bytes);
  });
  // Node's global console is `require('console')`: util.format over process.stdout/stderr.
  (globalThis as { console?: unknown }).console = nodeConsole;
  setUncaughtHandler((error) => {
    // Work a natural exit's 'exit' listeners queued: Node still reports its
    // throw (the run's status is already reported, backlog
    // distribution/isolate-host-natural-exit-listener-queued-work).
    if (phase === 'natural') writeDiagnostic(error);
    else if (!handleRealmUncaughtError(error)) fatal(error);
  });
  for (const name of EGRESS_MODULES) registerBuiltin(name, () => egressModule(name));
  for (const name of Object.keys(HOST_GAP_MODULES) as (keyof typeof HOST_GAP_MODULES)[])
    registerBuiltin(name, () => {
      hostGap[name] ??= HOST_GAP_MODULES[name]();
      return hostGap[name];
    });
  installCeilingGlobals();
  // Browser hosts' hold (ADR-0529) on the one host-async Node surface here: async WebAssembly.
  installWebAssemblyHold({ Function, WebAssembly });
  const { webidl } = installBlobGlobals();
  // Node's EventTarget/Event/CustomEvent/AbortController/AbortSignal (ADR-0579), over the same
  // `internal/webidl` as `Blob`, as in Node.
  const events = createEventClasses(webidl);
  bindEventClasses(events);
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
  nativeExit = riftyProcess.exit.bind(riftyProcess) as () => void;
}

/**
 * Node's `Blob`/`File` (ADR-0578): loaded with the runtime (their Node sources need its inspect,
 * timers and codec), globals before guest code; `buffer.Blob`/`buffer.File`, which `buffer.ts`
 * read at load (`undefined` here), bound to the same classes.
 */
function installBlobGlobals(): { readonly webidl: unknown } {
  const { Blob, File, webidl } = createBlobClasses();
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
  return { webidl };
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
 * Every way the host calls into the guest: launch (`run`, `runFile`), state
 * (`snapshot`, `restore`) and deliveries to a live process (`fire` a timer,
 * `rejection`). A delivery goes through this one gate: once the run's status is
 * out (`phase`) the process is gone for Node, so it runs nothing — `runCode`
 * disposes the isolate there, a sandbox captures its state after it (ADR-0568 §3).
 * One argument each: no spread through the guest's iterators.
 */
const delivered =
  <T>(deliver: (value: T) => void) =>
  (value: T): void => {
    if (phase === 'running') deliver(value);
  };
const deliveries = { fire: delivered(fireTimer), rejection: delivered(unhandledRejection) };

/** The realm's whole FS; whenever no guest code runs. After guest code ran, the result is guest-authored. */
function snapshot(options: SnapshotOptions): Uint8Array {
  refuseIfBroken();
  return snapshotFs(guestFs, options);
}

/** Replace the realm's FS; only in a fresh isolate (module cache, fds and cwd would keep the old tree). */
function restore(bytes: Uint8Array, options: SnapshotOptions): void {
  refuseIfBroken();
  if (started)
    throw new FsSnapshotError('ERR_FS_SNAPSHOT_NOT_FRESH', 'restore runs only before guest code');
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

Object.defineProperty(globalThis, '__riftyGuest', {
  value: Object.freeze({
    run,
    runFile,
    snapshot,
    restore,
    fire: deliveries.fire,
    rejection: deliveries.rejection,
  }),
  configurable: true,
});
