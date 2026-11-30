/**
 * PROBE, variant (D): what the isolate guest's `web-shim.ts`/`node-encoding.ts` give PR #472's
 * Node `EventTarget`/`AbortController` and node-blob's `internal/webidl`, taken from the browser realm
 * instead (prepare.mjs rewrites those two imports to this file in the copies under `al-probe/d/`).
 * Captured when this module evaluates, before the classes are installed as globals.
 */
const g = globalThis as unknown as Record<string, unknown>;
export const DOMException = g.DOMException as typeof globalThis.DOMException;
export const TextEncoder = g.TextEncoder as typeof globalThis.TextEncoder;
export const TextDecoder = g.TextDecoder as typeof globalThis.TextDecoder;
const hostQueueMicrotask = g.queueMicrotask as (cb: () => void) => void;
export function queueMicrotask(callback: unknown): void {
  hostQueueMicrotask(callback as () => void);
}
const perf = g.performance as Performance;
export const bridge = { now: (): number => perf.now() };
