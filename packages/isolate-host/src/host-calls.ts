/**
 * The consumer's side of a run's host calls (ADR-0591): `call` frames judged against the run's own
 * state, the functions started with their signal, their results encoded back. One per call, reset per
 * attempt; `started` survives attempts — a run that started a function is never rerun (§10).
 */
import { types } from 'node:util';
import type { Codec, HostValueRefusal } from './codec-loader.ts';
import type { HostCallError } from './protocol.ts';

/** A function given to a run: its one value, and a signal aborted at the run's end. */
export type HostFunction = (value: unknown, context: { readonly signal: AbortSignal }) => unknown;

/** `hostFunctions` read once (ADR-0591 §1): names and functions by index. */
export interface HostFunctionOption {
  readonly names: readonly string[];
  readonly fns: readonly HostFunction[];
}
/**
 * A run's functions with the value codec, `dist/codec.js`'s (loaded before the run: the packed host
 * carries no `@riftydev/*` dependency).
 */
export interface HostFunctionTable extends HostFunctionOption {
  readonly codec: Pick<
    Codec,
    | 'encodeHostValue'
    | 'decodeHostValue'
    | 'HostValueRefusal'
    | 'MAX_HOST_CALLS'
    | 'MAX_HOST_VALUE_BYTES'
  >;
}

/**
 * The option as a table, or `ERR_INVALID_ARG_TYPE`: an object whose own enumerable string keys each
 * hold a function. `undefined`: none.
 */
export function hostFunctionsOption(value: unknown): HostFunctionOption | undefined {
  if (value === undefined) return undefined;
  const invalid = (detail: string): TypeError =>
    Object.assign(
      new TypeError(`The "hostFunctions" option must be an object of functions; ${detail}`),
      { code: 'ERR_INVALID_ARG_TYPE' },
    );
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw invalid(
      `received ${value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value}`,
    );
  const names: string[] = [];
  const fns: HostFunction[] = [];
  for (const name of Object.keys(value)) {
    const fn = (value as Record<string, unknown>)[name];
    if (typeof fn !== 'function') throw invalid(`"${name}" is ${typeof fn}`);
    names.push(name);
    fns.push(fn as HostFunction);
  }
  return names.length === 0 ? undefined : { names, fns };
}

/** The guest's error for a refused value: the same text and code the guest's own refusal has. */
export function refusalError(name: string, refused: HostValueRefusal): HostCallError {
  return refused.limit
    ? {
        name: 'RangeError',
        message: `The value of host function "${name}" is past a limit: ${refused.detail}`,
        code: 'ERR_ISOLATE_HOST_FUNCTION_LIMIT',
      }
    : {
        name: 'TypeError',
        message: `The value of host function "${name}" cannot cross: ${refused.detail}`,
        code: 'ERR_ISOLATE_HOST_FUNCTION_VALUE',
      };
}

/**
 * A function's throw or rejection as the guest gets it (§12): an `Error` whose `message` reads as a
 * string gives that and a string or number `code`; anything else names the function only.
 */
export function hostError(name: string, thrown: unknown): HostCallError {
  let message: unknown;
  try {
    if (types.isNativeError(thrown)) message = thrown.message;
  } catch {
    message = undefined;
  }
  if (typeof message !== 'string')
    return { name: 'Error', message: `The host function "${name}" failed` };
  let code: unknown;
  try {
    code = (thrown as { code?: unknown }).code;
  } catch {
    code = undefined;
  }
  return typeof code === 'string' || typeof code === 'number'
    ? { name: 'Error', message, code }
    : { name: 'Error', message };
}

/** Where a call's outcome goes: `bytes` its encoded value, else `error`. */
export type Answer = (id: number, outcome: Uint8Array | HostCallError) => void;

interface Pending {
  readonly controller: AbortController;
  readonly bytes: number;
}

export class HostCalls {
  /** A function was started, in any attempt (ADR-0591 §10). */
  started = false;
  #next = 1;
  readonly #pending = new Map<number, Pending>();
  #bytes = 0;
  #ended = false;
  readonly table: HostFunctionTable;
  constructor(table: HostFunctionTable) {
    this.table = table;
  }

  /** The largest `call` payload the run may send now, or the violation. */
  maxPayload(): number | string {
    const { MAX_HOST_CALLS, MAX_HOST_VALUE_BYTES } = this.table.codec;
    if (this.#pending.size >= MAX_HOST_CALLS) return `host call past ${MAX_HOST_CALLS} in flight`;
    return 8 + MAX_HOST_VALUE_BYTES - this.#bytes;
  }

  /**
   * A `call` frame within `maxPayload`: judged (a string is the violation), then — `live`, the run
   * not settled — its function started in a microtask; else dropped, nothing started.
   */
  frame(p: Uint8Array, live: boolean, answer: Answer): string | undefined {
    if (p.byteLength < 9) return 'call payload';
    const view = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const id = view.getUint32(0);
    const index = view.getUint32(4);
    if (id !== this.#next) return `host call ${id}, expected ${this.#next}`;
    const fn = this.table.fns[index];
    if (fn === undefined) return `host function ${index} of ${this.table.fns.length}`;
    const bytes = p.byteLength - 8;
    const { codec } = this.table;
    if (this.#bytes + bytes > codec.MAX_HOST_VALUE_BYTES)
      return 'host calls past their bytes in flight';
    let value: unknown;
    try {
      value = codec.decodeHostValue(p.subarray(8));
    } catch {
      return 'host call value';
    }
    this.#next++;
    if (!live || this.#ended) return undefined;
    const controller = new AbortController();
    this.#pending.set(id, { controller, bytes });
    this.#bytes += bytes;
    this.started = true;
    const name = this.table.names[index] as string;
    queueMicrotask(() => {
      let result: Promise<unknown>;
      try {
        result = Promise.resolve(
          Reflect.apply(fn, undefined, [value, { signal: controller.signal }]),
        );
      } catch (thrown) {
        result = Promise.reject(thrown);
      }
      // Both handled: what settles after the run's end reaches nobody, and no rejection is unhandled.
      result.then(
        (v) => this.#settle(id, name, answer, () => codec.encodeHostValue(v, types.isProxy)),
        (thrown) => this.#settle(id, name, answer, () => hostError(name, thrown)),
      );
    });
    return undefined;
  }

  #settle(
    id: number,
    name: string,
    answer: Answer,
    outcome: () => Uint8Array | HostCallError,
  ): void {
    const call = this.#pending.get(id);
    if (call === undefined || this.#ended) return;
    this.#pending.delete(id);
    this.#bytes -= call.bytes;
    let out: Uint8Array | HostCallError;
    try {
      out = outcome();
    } catch (error) {
      out =
        error instanceof this.table.codec.HostValueRefusal
          ? refusalError(name, error as HostValueRefusal)
          : hostError(name, undefined);
    }
    answer(id, out);
  }

  /** The run's attempt ended: every pending function's signal aborts, nothing answers. */
  end(): void {
    this.#ended = true;
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    this.#bytes = 0;
    for (const { controller } of pending) controller.abort();
  }

  /** A fresh attempt (a rerun of a run that started nothing). */
  restart(): void {
    this.end();
    this.#ended = false;
    this.#next = 1;
  }
}
