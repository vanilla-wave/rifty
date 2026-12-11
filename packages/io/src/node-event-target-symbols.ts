/**
 * Node's `kResistStopPropagation`/`kWeakHandler` symbols bound by the host before guest code:
 * Node's own `event_target.js` in the isolate guest (ADR-0579), or the Cs `AbortSignal.prototype`
 * patch on browser and in-process hosts (`abort-signal-patch.ts`). Unbound, a listener is plain.
 */
let kResistStopPropagation: symbol | undefined;
let kWeakHandler: symbol | undefined;

export function bindNodeEventTargetSymbols(symbols: {
  readonly kResistStopPropagation: symbol;
  readonly kWeakHandler?: symbol;
}): void {
  kResistStopPropagation = symbols.kResistStopPropagation;
  if (symbols.kWeakHandler !== undefined) kWeakHandler = symbols.kWeakHandler;
}

export function boundEventTargetSymbols(): {
  readonly kResistStopPropagation: symbol | undefined;
  readonly kWeakHandler: symbol | undefined;
} {
  return { kResistStopPropagation, kWeakHandler };
}

/** `{ __proto__: null, once: true, [kResistStopPropagation]: true }` as Node's internal listeners pass it. */
export function resistingOnceOptions(): AddEventListenerOptions {
  const options = { __proto__: null, once: true } as unknown as Record<PropertyKey, unknown>;
  if (kResistStopPropagation !== undefined) options[kResistStopPropagation] = true;
  return options as AddEventListenerOptions;
}
