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
import { unpooledCopy } from '@riftydev/io';
import { AbortError } from '../internal/abort-error.ts';
import { Buffer, type Encoding } from './buffer.ts';
import { type Checks, type Outcome, valueOf } from './fs-io-turn.ts';
import { StringDecoder } from './string_decoder.ts';
import { byteLengthOf } from './view-bytes.ts';

type Signal = { aborted?: unknown; reason?: unknown } | null | undefined;

/** Node's `checkAborted`: an aborted signal's `AbortError`, its `reason` the cause; else null. */
export function abortErrorOf(signal: unknown): AbortError | null {
  const s = signal as Signal;
  return s?.aborted ? new AbortError(undefined, { cause: s.reason }) : null;
}

/** `readFileSync`'s internal `encoding` (no program reaches it): the store's own bytes, undecoded. */
export const STORE_BYTES = Symbol('store bytes') as unknown as Encoding;

/** An owned `Buffer` of `bytes`, never the pool: Node's `readFile` result (`Buffer.allocUnsafeSlow(size)`). */
export function ownedBuffer(bytes: Uint8Array): Buffer {
  return unpooledCopy(bytes);
}

type Read = {
  path: unknown;
  flag: string;
  fd: boolean;
  promise: boolean;
  signal(): unknown;
  encoding(): unknown;
};
type Flags = (flag: string) => { readonly readable: boolean; readonly writable: boolean };

/** Node's read chunk (`kReadFileBufferLength`): both forms check `aborted` before each. */
const READ_CHUNK = 512 * 1024;

/**
 * A path read's store failure Node meets after its open, so behind its abort checks. Only what rifty
 * knows is after it: a directory's `EISDIR` under a flag that does not write (Node opens a directory
 * read-only, its read fails — main's own `read` mapping of the code; a writing flag's `EISDIR` is its
 * open's) and a non-readable flag's `EBADF` (rifty's own check, after its open's preflight). Any
 * other is reported as it is, an aborted signal or not: rifty cannot tell whether it came before or
 * after the open (declared, backlog runtime-js/fs-async-op-io-rounds).
 */
function failedAfterOpen(error: unknown, flag: string, flags: Flags): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EISDIR') return !flags(flag).writable;
  return code === 'EBADF' && !flags(flag).readable;
}

/**
 * A read's steps around its operation, one body with or without a signal. A path read's operation is
 * its one store call, the store's own bytes; in the same turn, as Node's fs/promises after its open,
 * the signal and the encoding read, the promise form's `StringDecoder(encoding)`, then `decode` — the
 * bytes are the store's, read now: a later write may change them in place (WASI `fd_write` over a
 * `MemoryFsSync`). In the settling turn the abort checks, then the failure after the open or the
 * result; an open's failure wins over all of it. The checks run on bytes already read: as many as
 * Node's (callback: one per 512 KiB chunk; promise: two more), they stop nothing mid-way (declared).
 * A caller's fd: checked before its read (aborted: no bytes, no error); once read, delivered.
 */
export function readChecks<T extends Uint8Array | string>(
  r: Read,
  decode: (bytes: Uint8Array, encoding: Encoding | null) => T,
  flags: Flags,
): Checks<T, T> & { encoding(): Encoding } {
  let s: unknown;
  let encoding: unknown;
  const late = () => {
    s = r.signal();
    encoding = r.encoding();
  };
  const empty = (): T => {
    const e = encoding as Encoding | undefined;
    return (e ? Buffer.alloc(0).toString(e) : Buffer.alloc(0)) as T;
  };
  return {
    encoding: () => (r.fd ? (encoding as Encoding) : STORE_BYTES),
    before: () => {
      if (!r.fd) return null;
      late();
      return abortErrorOf(s) ? empty : null;
    },
    after: (outcome) => {
      if (r.fd) return () => valueOf(outcome);
      if (outcome.kind === 'error' && !failedAfterOpen(outcome.error, r.flag, flags))
        throw outcome.error;
      late();
      if (r.promise && encoding)
        new (StringDecoder as unknown as new (e: unknown) => object)(encoding);
      let chunks = 1;
      let result: Outcome<T>;
      if (outcome.kind === 'error') result = outcome;
      else {
        const bytes = outcome.value as Uint8Array;
        if (s !== undefined) chunks = readChunks(bytes);
        try {
          result = { kind: 'value', value: decode(bytes, (encoding ?? null) as Encoding | null) };
        } catch (error) {
          result = { kind: 'error', error };
        }
      }
      return () => {
        if (s !== undefined)
          for (let i = (r.promise ? 2 : 0) + chunks; i > 0; i--) {
            const error = abortErrorOf(s);
            if (error) throw error;
          }
        return valueOf(result);
      };
    },
  };
}

/** Node's reads of `bytes`: one per started chunk, at least one. */
function readChunks(bytes: Uint8Array): number {
  const size = byteLengthOf(bytes);
  let chunks = 1;
  while (chunks * READ_CHUNK < size) chunks++;
  return chunks;
}

/**
 * A write's checks over `r.signal()` (read when its turn runs): aborted, `open()` alone, then
 * `AbortError`. `again` is fs/promises' second check, before its first write, its handle's view of
 * the bytes read in between.
 */
export function writeChecks(
  r: { promise: boolean; signal(): unknown },
  open: () => void,
): Checks<void> & { again<B extends { byteLength: number }>(bytes: B): B } {
  let s: unknown;
  const stop = (): null => {
    const error = abortErrorOf(s);
    if (!error) return null;
    open();
    throw error;
  };
  return {
    before: () => {
      s = r.signal();
      return stop();
    },
    after: (outcome) => () => valueOf(outcome),
    again: (bytes) => {
      if (r.promise && s !== undefined && bytes.byteLength > 0) stop();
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
