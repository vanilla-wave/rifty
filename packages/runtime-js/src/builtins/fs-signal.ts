/**
 * `options.signal` of `readFile`/`writeFile`/`appendFile`, callback and `fs.promises` (Node
 * v24.16.0 `checkAborted`: `lib/fs.js`, `internal/fs/read/context.js`, `internal/fs/promises.js`).
 * The call-time check is the caller's (`fs-arguments.ts`); here Node's later ones, on the two turns
 * of `fs-io-turn.ts`, never contradicting what the operation did. A write: before the write (its
 * open done) — aborted, the open alone, then `AbortError`; once written it completes. A caller's fd
 * read: before the read — aborted, no bytes and no error (Node's user-fd close drops it); once read
 * its bytes are delivered. A path read (no effect on the file): its open first (its error wins), then
 * all after it, whose error waits for a check at completion, before the result is delivered (an
 * abort wins, as Node's check comes before its read). Each check reads `aborted` as often as Node's.
 * Only checks, run by `ioTurn` for the turn and the process end alike; the operation is the
 * caller's, so a call without a signal runs as without this file. Declared: an abort after the operation's turn is too late for a write or an
 * fd read (Node's open is its own round trip; backlog runtime-js/fs-async-op-io-rounds).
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

/**
 * A read's checks over `r.signal()` (read when its turn runs). Without a signal: none, the operation
 * as it is. With one, a path read is two phases: `open` here (its error wins over an abort; the promise
 * form's decoder after it: `StringDecoder(encoding)`), then the operation — everything after the open,
 * its error held until the abort check. `opened` tells the operation which it is; `encoding` is the
 * one read after the open.
 */
export function readChecks<T>(r: Read, open: () => void) {
  let s: unknown;
  let opened = false;
  let encoding: unknown;
  const checks = {
    opened: () => opened,
    encoding: () => encoding,
    before: (): { readonly value: string | Buffer } | undefined => {
      s = r.signal();
      if (s === undefined) return undefined;
      if (r.fd) {
        if (!abortErrorOf(s)) return undefined;
        const e = r.encoding() as Encoding | undefined;
        return { value: e ? Buffer.alloc(0).toString(e) : Buffer.alloc(0) };
      }
      open();
      opened = true;
      encoding = r.encoding();
      if (r.promise && encoding)
        new (StringDecoder as unknown as new (e: unknown) => object)(encoding);
      return undefined;
    },
    completion: (outcome: Outcome<T>): T => {
      // fs/promises checks after its open, after its fstat and before its read; lib/fs before its read.
      for (let i = opened ? (r.promise ? 3 : 1) : 0; i > 0; i--) {
        const error = abortErrorOf(s);
        if (error) throw error;
      }
      if ('error' in outcome) throw outcome.error;
      return outcome.value;
    },
  };
  return checks;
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
