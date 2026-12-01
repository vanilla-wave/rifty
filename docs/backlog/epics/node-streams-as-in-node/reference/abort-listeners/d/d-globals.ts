/**
 * PROBE, variant (D): Node v24.16.0's `EventTarget`, `Event`, `CustomEvent`, `AbortController`,
 * `AbortSignal` (PR #472's generated module, `packages/isolate-guest/src/guest/node-event-target/`,
 * copied by prepare.mjs) as the browser realm's globals, as the isolate guest installs them
 * (`web-shim.ts` `bindEventClasses`: writable, configurable, non-enumerable data properties).
 */
import { NotImplementedError } from '../../packages/io/src/index.ts';
import { bindNotImplemented } from './loud.ts';
import { createBlobClasses } from './node-blob/bindings.ts';
import { createEventClasses } from './node-event-target/bindings.ts';

export function installNodeEventGlobals(): {
  readonly resist: symbol;
  readonly weak: symbol;
  readonly kEvents: symbol;
  readonly host: Readonly<Record<string, unknown>>;
} {
  bindNotImplemented(NotImplementedError);
  const { webidl } = createBlobClasses();
  const events = createEventClasses(webidl);
  const g = globalThis as unknown as Record<string, unknown>;
  const host: Record<string, unknown> = {};
  for (const name of ['EventTarget', 'Event', 'CustomEvent', 'AbortController', 'AbortSignal']) {
    host[name] = g[name];
    Object.defineProperty(g, name, {
      value: (events as unknown as Record<string, unknown>)[name],
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  const et = events.eventTarget as Record<string, symbol>;
  return {
    resist: et.kResistStopPropagation as symbol,
    weak: et.kWeakHandler as symbol,
    kEvents: et.kEvents as symbol,
    host,
  };
}
