import { NotImplementedError } from '@riftydev/io';
import { Wasi, type WasiOptions, type WasiStdio } from '@riftydev/runtime-wasi';
import { invalidArgTypeMessage, outOfRange } from '../internal/node-received.ts';
import { readSync, writeSync } from './fs.ts';

type StdioName = 'stdin' | 'stdout' | 'stderr';
type NodeWasiOptions = Omit<WasiOptions, StdioName | 'stdio'> & {
  version: string;
} & Partial<Record<StdioName, number>>;

const WASI_EBADF = 8;
/** One guest read never asks the process for more than this (as `fs.readSync` on stdin). */
const MAX_STDIN_READ = 64 * 1024;

/** Node `validateInt32(value, 'options.<name>', 0)`; then rifty's own bound: fds 0-2. */
function stdioFd(options: NodeWasiOptions, name: StdioName, fallback: number): number {
  const value: unknown = options[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'number') {
    throw Object.assign(new TypeError(invalidArgTypeMessage(`options.${name}`, 'number', value)), {
      code: 'ERR_INVALID_ARG_TYPE',
    });
  }
  if (!Number.isInteger(value)) throw outOfRange(`options.${name}`, 'an integer', value);
  if (value < 0 || value > 2147483647) {
    throw outOfRange(`options.${name}`, '>= 0 && <= 2147483647', value);
  }
  if (value > 2) {
    // TODO(backlog: runtime-wasi/node-wasi-stdio-fd-routing) rifty models guest stdio as
    // the process's streams; a file fd also needs fd_seek/fdstat over that file.
    throw new NotImplementedError(`wasi.WASI.options.${name}`, `host fd ${value}: only 0-2`);
  }
  return value;
}

/** A process-fd error is the guest's errno, as uvwasi's; anything else stays loud. */
function guestErrno(error: unknown): number {
  if ((error as { code?: unknown } | null)?.code === 'EBADF') return WASI_EBADF;
  throw error;
}

/** `fs.readSync(0)`'s gaps where the process has no synchronous stdin (`fs-stdio.ts`, `process-stdin-reader.ts`). */
const NO_SYNC_STDIN = new Set(['fs.readSync.stdin', 'fs.stdin']);

/**
 * Guest fd 0/1/2 on the process's fds, as Node's uvwasi (bytes, synchronous): the same
 * route as `fs.readSync`/`fs.writeSync` on those fds, in the realm the WASI lives in.
 * No synchronous stdin (isolate `exec`, SDK `run`, a no-COI or same-realm child): the guest
 * reads EOF, Node's answer where the process has no stdin; the realm cannot tell that from
 * stdin that arrives only asynchronously (a no-COI or same-realm child's `child.stdin`), which
 * is then not seen (backlog `runtime-js/process-stdin-no-input-never-ends`).
 */
function processStdio(options: NodeWasiOptions): WasiStdio {
  const stdin = stdioFd(options, 'stdin', 0);
  const stdout = stdioFd(options, 'stdout', 1);
  const stderr = stdioFd(options, 'stderr', 2);
  return {
    write(fd, bytes) {
      try {
        writeSync(fd === 1 ? stdout : stderr, bytes);
        return 0;
      } catch (error) {
        return guestErrno(error);
      }
    },
    read(length) {
      const buffer = new Uint8Array(Math.min(length, MAX_STDIN_READ));
      try {
        return buffer.subarray(0, readSync(stdin, buffer, 0, buffer.length, null));
      } catch (error) {
        const feature = (error as { feature?: unknown } | null)?.feature;
        if (typeof feature === 'string' && NO_SYNC_STDIN.has(feature)) return new Uint8Array(0);
        return guestErrno(error);
      }
    },
  };
}

function invalidArgType(name: string, received: unknown): TypeError {
  const type = received === undefined ? 'undefined' : typeof received;
  return Object.assign(
    new TypeError(`The "${name}" property must be of type string. Received ${type}`),
    { code: 'ERR_INVALID_ARG_TYPE' },
  );
}

function invalidArgValue(version: string): TypeError {
  return Object.assign(
    new TypeError(`The property 'options.version' unsupported WASI version. Received '${version}'`),
    { code: 'ERR_INVALID_ARG_VALUE' },
  );
}

function alreadyStarted(): Error {
  return Object.assign(new Error('WASI instance has already started'), {
    code: 'ERR_WASI_ALREADY_STARTED',
  });
}

function requireExportedMemory(instance: WebAssembly.Instance): void {
  const memory = (instance as { exports?: Record<string, unknown> }).exports?.memory;
  if (!(memory instanceof WebAssembly.Memory)) {
    // Message verified verbatim against Node v24 `node:wasi`.
    throw Object.assign(
      new TypeError('"instance.exports.memory" property must be a WebAssembly.Memory object'),
      { code: 'ERR_INVALID_ARG_TYPE' },
    );
  }
}

/**
 * Node-facing `node:wasi.WASI` over rifty's lower-level {@link Wasi} runner.
 * Adds the Node contract the runner deliberately omits (it stays a lenient
 * internal preview1 runner used by `runWasi`/`runWasiInWorker`):
 *   - `options.version` validation (ERR_INVALID_ARG_TYPE / ERR_INVALID_ARG_VALUE);
 *     `'unstable'` (snapshot0) is a loud `NotImplementedError` — the runner only
 *     serves the `wasi_snapshot_preview1` namespace, so accepting `'unstable'`
 *     would silently mis-link the guest (different namespace + syscall ABI).
 *   - single-entry guard: `start()`/`initialize()` may run once (a second call
 *     throws `ERR_WASI_ALREADY_STARTED`). Node latches `started` after memory
 *     validation but BEFORE the `_start` shape check (lib/wasi.js
 *     `finalizeBindings`, verified vs Node v24), so a memory failure is retryable
 *     while a missing-`_start` failure latches (its retry throws ALREADY_STARTED).
 *   - both require an exported `WebAssembly.Memory` (ERR_INVALID_ARG_TYPE),
 *     matching Node (the runner would otherwise defer to a lazy "memory not set").
 *   - `stdin`/`stdout`/`stderr` are host fd numbers (default 0/1/2), not the runner's
 *     callbacks: guest stdio goes to the process's fds as bytes ({@link processStdio}).
 */
export class WASI extends Wasi {
  #started = false;

  constructor(options?: NodeWasiOptions) {
    if (options === undefined || options === null || typeof options.version !== 'string') {
      throw invalidArgType('options.version', options?.version);
    }
    if (options.version === 'unstable') {
      // Node accepts 'unstable' (snapshot0), but rifty's runner only builds the
      // `wasi_snapshot_preview1` namespace and preview1 syscall ABI. Accepting it
      // would silently mis-link the guest; honest loud gap instead of a flatten.
      // TODO(backlog: runtime-wasi/wasi-unstable-version-support)
      throw new NotImplementedError(
        'wasi.WASI.version:unstable',
        'rifty implements WASI preview1 only',
      );
    }
    if (options.version !== 'preview1') {
      throw invalidArgValue(options.version);
    }
    super({
      ...options,
      stdin: undefined,
      stdout: undefined,
      stderr: undefined,
      stdio: processStdio(options),
    });
  }

  override start(instance: WebAssembly.Instance): number {
    // Node `finalizeBindings` order: validate memory (retryable) → latch `started`
    // → THEN the runner validates `_start`/runs. So a missing-`_start` failure is
    // already latched and a retry throws ERR_WASI_ALREADY_STARTED, matching Node.
    requireExportedMemory(instance);
    if (this.#started) throw alreadyStarted();
    this.#started = true;
    return super.start(instance);
  }

  override initialize(instance: WebAssembly.Instance): void {
    requireExportedMemory(instance);
    if (this.#started) throw alreadyStarted();
    this.#started = true;
    super.initialize(instance);
  }
}

const wasiModule = { WASI };

export default wasiModule;
