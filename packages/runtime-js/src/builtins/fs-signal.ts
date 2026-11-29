/**
 * `options.signal` of `readFile`/`writeFile`/`appendFile`, callback and `fs.promises` (Node
 * v24.16.0 `checkAborted`: `lib/fs.js`, `internal/fs/read/context.js`, `internal/fs/promises.js`).
 * The call-time check is the caller's (`fs-arguments.ts`); here Node's later ones, on the two turns
 * of `fs-io-turn.ts`, never contradicting what the operation did, run by `ioTurn` for the turn and
 * the process end alike; the steps are the same with or without a signal, only the abort checks
 * depend on one. A write: before the write — aborted, the open alone, then `AbortError`; once
 * written it completes. A caller's fd read: before the read — aborted, no bytes and no error (Node's
 * user-fd close drops it); once read, delivered. A path read: main's one store call, then as Node
 * after its open the late reads, the decoder and the abort checks — as many as Node's, on bytes
 * already read (`readFailure`: which failures wait for them). Declared (backlog
 * runtime-js/fs-async-op-io-rounds; Node's open is its own round trip): an abort after the
 * operation's turn is too late for a write or an fd read; the operation runs whole (a write and an fd
 * read check a fixed number of times); a write reads `signal`/`aborted` before its open; a read takes
 * its bytes before Node's late reads; a store failure other than a directory's `EISDIR` is reported
 * even when aborted.
 */
import { AbortError } from '../internal/abort-error.ts';
import { Buffer, type Encoding } from './buffer.ts';
import type { Outcome } from './fs-io-turn.ts';
import { StringDecoder } from './string_decoder.ts';

type Signal = { aborted?: unknown; reason?: unknown } | null | undefined;

/** Node's `checkAborted`: an aborted signal's `AbortError`, its `reason` the cause; else null. */
export function abortErrorOf(signal: unknown): AbortError | null {
  const s = signal as Signal;
  return s?.aborted ? new AbortError(undefined, { cause: s.reason }) : null;
}

type Read = { fd: boolean; promise: boolean; signal(): unknown; encoding(): unknown };

/** Node's read chunk (`kReadFileBufferLength`): both forms check `aborted` before each. */
const READ_CHUNK = 512 * 1024;

/** A path read's outcome: its bytes, or a failure Node meets before its open's check or after it. */
export type ReadPhases =
  | { readonly open: unknown }
  | { readonly read: unknown }
  | { readonly bytes: Uint8Array };

/**
 * A path read's failure, placed against Node's open. After it, held until the abort check, only
 * what rifty knows is after it: a directory's `EISDIR` under a flag that does not write (Node opens a
 * directory read-only, its read fails — main's own `read` mapping of the code; a writing flag's
 * `EISDIR` is its open's) and a non-readable flag's `EBADF` (rifty's own check, after
 * its open's preflight). Any other store failure is reported as it is, an aborted signal or not:
 * rifty cannot tell whether it came before or after the open (declared, backlog
 * runtime-js/fs-async-op-io-rounds).
 */
export function readFailure(
  error: unknown,
  flag: () => { readonly readable: boolean; readonly writable: boolean },
): ReadPhases {
  const code = (error as { code?: unknown } | null)?.code;
  const afterOpen =
    (code === 'EISDIR' && !flag().writable) || (code === 'EBADF' && !flag().readable);
  return afterOpen ? { read: error } : { open: error };
}

/**
 * A read's steps around its operation, one body with or without a signal. A path read: the
 * operation is its one store call (`ReadPhases`); then, as Node's fs/promises after its open, the
 * signal and the encoding read, the promise form's `StringDecoder(encoding)`, the abort checks, the
 * failure after the open or the decode (`decode`). An open's failure wins over all of it. The checks
 * run on bytes already read: as many as Node's (callback: one per 512 KiB chunk; promise: two more),
 * they stop nothing mid-way (declared). A caller's fd: checked before its read (aborted: no bytes,
 * no error); once read, delivered.
 */
export function readChecks<T>(r: Read, decode: (bytes: Uint8Array, encoding: unknown) => T) {
  let s: unknown;
  let encoding: unknown;
  const empty = (): T => {
    const e = encoding as Encoding | undefined;
    return (e ? Buffer.alloc(0).toString(e) : Buffer.alloc(0)) as T;
  };
  return {
    encoding: () => encoding,
    before: (): { readonly value: T } | undefined => {
      if (!r.fd) return undefined;
      s = r.signal();
      encoding = r.encoding();
      return abortErrorOf(s) ? { value: empty() } : undefined;
    },
    completion: (outcome: Outcome<T | ReadPhases>): T => {
      if ('error' in outcome) throw outcome.error;
      if (r.fd) return outcome.value as T;
      const phases = outcome.value as ReadPhases;
      if ('open' in phases) throw phases.open;
      s = r.signal();
      encoding = r.encoding();
      if (r.promise && encoding)
        new (StringDecoder as unknown as new (e: unknown) => object)(encoding);
      if (s !== undefined) {
        const size = 'bytes' in phases ? phases.bytes.byteLength : 0;
        const chunks = Math.max(1, Math.ceil(size / READ_CHUNK));
        for (let i = (r.promise ? 2 : 0) + chunks; i > 0; i--) {
          const error = abortErrorOf(s);
          if (error) throw error;
        }
      }
      if ('read' in phases) throw phases.read;
      return decode(phases.bytes, encoding);
    },
  };
}

/**
 * A write's checks over `r.signal()` (read when its turn runs): aborted, `open()` alone, then
 * `AbortError`. `again` is fs/promises' second check, before its first write, its handle's view of
 * the bytes read in between.
 */
export function writeChecks(r: { promise: boolean; signal(): unknown }, open: () => void) {
  let s: unknown;
  const stop = (): undefined => {
    const error = abortErrorOf(s);
    if (!error) return undefined;
    open();
    throw error;
  };
  return {
    before: () => {
      s = r.signal();
      return stop();
    },
    again: <B extends { byteLength: number }>(bytes: B): B => {
      if (r.promise && bytes.byteLength > 0) stop();
      return bytes;
    },
  };
}

/** The callback form's call-time `checkAborted`: aborted, it calls back inside the call, as Node. */
export function calledBack(record: { aborted: Error | null }, cb: unknown): boolean {
  if (record.aborted) (cb as (error: Error) => void)(record.aborted);
  return record.aborted !== null;
}

/** The promise form's call-time `checkAborted`: its record, unless aborted (a throw rejects). */
export function unaborted<R extends { aborted: Error | null }>(record: R): R {
  if (record.aborted) throw record.aborted;
  return record;
}
