/**
 * `require('rifty:host')` (ADR-0591): the consumer's functions a run was given, by name. A call encodes
 * its one value here, in the guest's realm (`host-values.ts`), and leaves as the bridge's `call`; its
 * result comes back as `settle`, a host task of its own. Every lookup on the call path is captured at
 * load: what guest code replaced later changes nothing here.
 */
import { registerBuiltin } from '@riftydev/runtime-js';
import { proxyIdentity, ref, unref } from '@riftydev/runtime-js/internal';
import {
  HostValueRefusal,
  MAX_HOST_CALLS,
  MAX_HOST_VALUE_BYTES,
  encodeHostValue,
} from '../host-values.ts';
import { bridge } from './host-bridge.ts';

const PromiseOf = Promise;
const ErrorOf = Error;
const TypeErrorOf = TypeError;
const RangeErrorOf = RangeError;
const { create, defineProperty, freeze, hasOwn } = Object;
const { apply: reflectApply } = Reflect;
const typedArrayByteLength = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype) as object,
  'byteLength',
)?.get as (this: unknown) => number;
const mapGet = Map.prototype.get;
const mapSet = Map.prototype.set;
const mapDelete = Map.prototype.delete;

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly bytes: number;
}
const pending = new Map<number, Pending>();
let inFlightBytes = 0;
let inFlight = 0;

const CTORS = { Error: ErrorOf, TypeError: TypeErrorOf, RangeError: RangeErrorOf } as const;
type ErrorName = keyof typeof CTORS;

/** An error of the guest's realm with `stack` `Name: message`: no frame of either side. */
function frameless(name: ErrorName, message: string, code?: string | number): Error {
  const error = new CTORS[name](message);
  // Its name as given: the guest's `Error.prototype.name` is not read.
  defineProperty(error, 'stack', {
    value: `${name}: ${message}`,
    writable: true,
    configurable: true,
  });
  if (code !== undefined)
    defineProperty(error, 'code', {
      value: code,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  return error;
}

function refusal(name: string, refused: HostValueRefusal): Error {
  return refused.limit
    ? frameless(
        'RangeError',
        `The value of host function "${name}" is past a limit: ${refused.detail}`,
        'ERR_ISOLATE_HOST_FUNCTION_LIMIT',
      )
    : frameless(
        'TypeError',
        `The value of host function "${name}" cannot cross: ${refused.detail}`,
        'ERR_ISOLATE_HOST_FUNCTION_VALUE',
      );
}

/**
 * Registers `rifty:host` over `names` (none: no module, as Node). `open()`: the run still starts
 * calls — no `process.exit()` or fatal yet, or a natural end's `'exit'` listeners running (entry).
 */
export function installHostModule(names: readonly string[], open: () => boolean): void {
  if (names.length === 0) return;
  const isProxy = proxyIdentity().isProxy;
  const host = create(null) as Record<string, unknown>;
  for (let index = 0; index < names.length; index++) {
    const name = names[index] as string;
    const fn = {
      // `length` 1, its own `name`: a method, so no constructor.
      // A rest parameter, not `arguments`: collected without the guest's array iterator.
      [name](value?: unknown, ...more: unknown[]): Promise<unknown> {
        if (more.length > 0)
          throw frameless(
            'TypeError',
            `Host function "${name}" takes one value; pass several in one object`,
            'ERR_ISOLATE_HOST_FUNCTION_VALUE',
          );
        if (inFlight >= MAX_HOST_CALLS)
          throw refusal(name, new HostValueRefusal(true, `${MAX_HOST_CALLS} calls are in flight`));
        let bytes: Uint8Array;
        try {
          bytes = encodeHostValue(value, isProxy);
        } catch (error) {
          if (error instanceof HostValueRefusal) throw refusal(name, error);
          throw error;
        }
        const size = reflectApply(typedArrayByteLength, bytes, []) as number;
        if (inFlightBytes + size > MAX_HOST_VALUE_BYTES)
          throw refusal(
            name,
            new HostValueRefusal(
              true,
              `the values of the calls in flight would pass ${MAX_HOST_VALUE_BYTES} encoded bytes`,
            ),
          );
        let settle: Pending | undefined;
        const promise = new PromiseOf<unknown>((resolve, reject) => {
          settle = { resolve, reject, bytes: size };
        });
        // Exiting: Node starts the I/O and the process ends before it completes — nothing starts here.
        if (!open()) return promise;
        const id = bridge.call(index, bytes);
        if (id === 0) return promise;
        reflectApply(mapSet, pending, [id, settle]);
        inFlight++;
        inFlightBytes += size;
        // An outstanding request holds the loop, as libuv's does.
        ref();
        return promise;
      },
    }[name];
    defineProperty(host, name, {
      value: fn,
      writable: false,
      enumerable: true,
      configurable: false,
    });
  }
  freeze(host);
  registerBuiltin('rifty:host', () => host);
}

/**
 * Call `id` settled (`GuestEntry.settle`): `ok` its value, a copy of the consumer's; else the error's
 * `{ name, message, code? }`. A host task of its own: its reactions run in this turn.
 */
export function settleHostCall(id: number, ok: boolean, value: unknown): void {
  const call = reflectApply(mapGet, pending, [id]) as Pending | undefined;
  if (call === undefined) return;
  reflectApply(mapDelete, pending, [id]);
  inFlight--;
  inFlightBytes -= call.bytes;
  unref();
  if (ok) {
    call.resolve(value);
    return;
  }
  // The worker's copy, own data each (a key it left out would read the guest's prototype).
  const error = value as { name: string; message: string; code?: string | number };
  const name = error.name === 'TypeError' || error.name === 'RangeError' ? error.name : 'Error';
  call.reject(frameless(name, error.message, hasOwn(error, 'code') ? error.code : undefined));
}
