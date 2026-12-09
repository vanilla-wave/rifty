/**
 * Node v24.16.0 `util.aborted(signal, resource)` (`internal/abort_controller`). The isolate binds
 * Node's own (its `AbortSignal` is Node's, ADR-0579); elsewhere this mirror over the host
 * `AbortSignal`: Node's weak listener (`kWeakHandler`) is a `WeakRef` on `resource`, and
 * `kResistStopPropagation` is honoured only where the realm's `EventTarget` is Node's
 * (`resistingOnceOptions`; backlog runtime-js/stream-core-abort-listeners-host-event-target).
 */
import { resistingOnceOptions } from '@riftydev/io';
import { invalidArgTypeMessage } from '../internal/node-received.ts';
import { withCode } from '../internal/primordial-error.ts';

type Aborted = (signal: unknown, resource: unknown) => Promise<unknown>;

let nodeAborted: Aborted | undefined;

/** The host whose `AbortSignal` is Node's binds Node's `aborted` before guest code. */
export function bindNodeAborted(fn: Aborted): void {
  nodeAborted = fn;
}

const SignalPrototype: object | undefined = globalThis.AbortSignal?.prototype;
const isPrototypeOf = Object.prototype.isPrototypeOf;
const PromisePrimordial = Promise;
const resolvePrimordial = Promise.resolve;
const WeakRefPrimordial = WeakRef;
const derefPrimordial = WeakRef.prototype.deref;
const apply = Reflect.apply;

/** Node removes the listener when `resource` is collected; so does this. */
const collected = new FinalizationRegistry<() => void>((remove) => remove());

async function hostAborted(signal: unknown, resource: unknown): Promise<unknown> {
  if (SignalPrototype === undefined || !apply(isPrototypeOf, SignalPrototype, [signal]))
    throw withCode(
      new TypeError(invalidArgTypeMessage('signal', 'AbortSignal', signal)),
      'ERR_INVALID_ARG_TYPE',
    );
  if (resource === null || (typeof resource !== 'object' && typeof resource !== 'function'))
    throw withCode(
      new TypeError(invalidArgTypeMessage('resource', 'object', resource)),
      'ERR_INVALID_ARG_TYPE',
    );
  const target = signal as AbortSignal;
  if (target.aborted) return apply(resolvePrimordial, PromisePrimordial, []);
  let resolve!: (event: Event) => void;
  const promise = new PromisePrimordial<unknown>((r) => {
    resolve = r;
  });
  const ref = new WeakRefPrimordial(resource);
  const listener = (event: Event): void => {
    collected.unregister(ref);
    if (apply(derefPrimordial, ref, []) !== undefined) resolve(event);
  };
  target.addEventListener('abort', listener, resistingOnceOptions());
  collected.register(resource, () => target.removeEventListener('abort', listener), ref);
  return promise;
}

export function aborted(signal: unknown, resource: unknown): Promise<unknown> {
  return (nodeAborted ?? hostAborted)(signal, resource);
}
