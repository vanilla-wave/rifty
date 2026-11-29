/**
 * `options.signal` of `readFile`/`writeFile`/`appendFile`, callback and `fs.promises` (Node
 * v24.16.0 `checkAborted`: `lib/fs.js`, `internal/fs/read/context.js`, `internal/fs/promises.js`).
 * The call-time check is the caller's (`fs-arguments.ts`); here Node's later ones, mapped onto the
 * two turns of `fs-io-turn.ts`. A write: before its first write, its open done — so when the
 * operation runs, aborted: the open alone (the file it made stays), then `AbortError`. A read: before
 * its last read — so at completion, before the result is delivered. An open's error wins (Node
 * checks after it). A caller's fd read aborted: no bytes, no error (Node's user-fd close drops it).
 * Declared: a write aborted between its operation and completion is `ABORT_ERR` with the data
 * written (Node: its open round trip first, nothing written; backlog runtime-js/signal-apis-as-node).
 */
import { AbortError } from '../internal/abort-error.ts';
import { Buffer, type Encoding } from './buffer.ts';

type Signal = { aborted?: unknown; reason?: unknown } | null | undefined;
/** An operation and its completion check (`ioTurn`'s arguments). */
export type Checked<T> = readonly [() => T, (value: T) => T];

/** Node's `checkAborted`: an aborted signal's `AbortError`, its `reason` the cause; else null. */
export function abortErrorOf(signal: unknown): AbortError | null {
  const s = signal as Signal;
  return s?.aborted ? new AbortError(undefined, { cause: s.reason }) : null;
}

type Read = { fd: boolean; signal(): unknown; encoding(): unknown };

/** A read over `r.signal()` (read when it runs): a caller's fd checked before the read too. */
export function checkedRead<T>(r: Read, read: () => T): Checked<T | string | Buffer> {
  let s: unknown;
  const checked = (value: () => T): T | string | Buffer => {
    const error = abortErrorOf(s);
    if (!error) return value();
    if (!r.fd) throw error;
    const encoding = r.encoding() as Encoding | undefined;
    return encoding ? Buffer.alloc(0).toString(encoding) : Buffer.alloc(0);
  };
  return [
    () => {
      s = r.signal();
      return r.fd ? checked(read) : read();
    },
    (value) => checked(() => value as T),
  ];
}

/** A write over `signal()` (read when it runs); aborted then: `open()` alone. */
export function checkedWrite<T>(
  signal: () => unknown,
  write: () => T,
  open: () => void,
): Checked<T> {
  let s: unknown;
  return [
    () => {
      s = signal();
      const error = abortErrorOf(s);
      if (!error) return write();
      open();
      throw error;
    },
    (value) => {
      const error = abortErrorOf(s);
      if (error) throw error;
      return value;
    },
  ];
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
