/**
 * `options.signal` of `readFile`/`writeFile`/`appendFile`, callback and `fs.promises` (Node
 * v24.16.0 `checkAborted`: `lib/fs.js`, `internal/fs/read/context.js`, `internal/fs/promises.js`).
 * The call-time check is the caller's (`fs-arguments.ts`); here Node's later ones, on the two turns
 * of `fs-io-turn.ts`, never contradicting what the operation did. A write: before the write (its
 * open done) — aborted, the open alone, then `AbortError`; once written it completes. A caller's fd
 * read: before the read — aborted, no bytes and no error (Node's user-fd close drops it); once read
 * its bytes are delivered. A path read (no effect on the file): also at completion, before the
 * result is delivered; an error of the read after its open (`syscall: 'read'`) waits for that check,
 * as Node's comes after it; an open's error does not. Each check reads `aborted` as often as Node's.
 * Declared: an abort after the operation's turn is too late for a write or an fd read (Node's open
 * is its own round trip; backlog runtime-js/fs-async-op-io-rounds).
 */
import { AbortError } from '../internal/abort-error.ts';
import { Buffer, type Encoding } from './buffer.ts';

type Signal = { aborted?: unknown; reason?: unknown } | null | undefined;
type Outcome<T> = { readonly value: T } | { readonly error: unknown };
/** An operation and its completion (`ioTurn`'s arguments). */
export type Checked<T> = readonly [() => Outcome<T>, (outcome: Outcome<T>) => T];

/** Node's `checkAborted`: an aborted signal's `AbortError`, its `reason` the cause; else null. */
export function abortErrorOf(signal: unknown): AbortError | null {
  const s = signal as Signal;
  return s?.aborted ? new AbortError(undefined, { cause: s.reason }) : null;
}

type Read = { fd: boolean; promise: boolean; signal(): unknown; encoding(): unknown };

/** A read over `r.signal()` (read when it runs). */
export function checkedRead<T>(r: Read, read: () => T): Checked<T | string | Buffer> {
  let s: unknown;
  return [
    () => {
      s = r.signal();
      if (r.fd) {
        if (!abortErrorOf(s)) return { value: read() };
        const encoding = r.encoding() as Encoding | undefined;
        return { value: encoding ? Buffer.alloc(0).toString(encoding) : Buffer.alloc(0) };
      }
      try {
        return { value: read() };
      } catch (error) {
        if ((error as { syscall?: unknown } | null)?.syscall !== 'read') throw error;
        return { error };
      }
    },
    (outcome) => {
      // fs/promises checks after its open, after its fstat and before its read; lib/fs before its read.
      for (let i = r.fd ? 0 : r.promise ? 3 : 1; i > 0; i--) {
        const error = abortErrorOf(s);
        if (error) throw error;
      }
      if ('error' in outcome) throw outcome.error;
      return outcome.value;
    },
  ];
}

/**
 * A write over `r.signal()` (read when it runs): aborted, `open()` alone. fs/promises checks again
 * before its first write, its handle's view of the bytes read in between.
 */
export function checkedWrite<B extends { byteLength: number }>(
  r: { promise: boolean; signal(): unknown },
  prepare: () => B,
  write: (bytes: B) => void,
  open: () => void,
): () => void {
  return () => {
    const s = r.signal();
    const stop = (): void => {
      const error = abortErrorOf(s);
      if (!error) return;
      open();
      throw error;
    };
    stop();
    const bytes = prepare();
    if (r.promise && bytes.byteLength > 0) stop();
    write(bytes);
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
