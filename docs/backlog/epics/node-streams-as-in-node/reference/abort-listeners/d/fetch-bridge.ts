/**
 * PROBE, variant (Df): D plus one bridge at rifty's own `fetch` seam. rifty's guest `fetch`
 * (`runtime-js/builtins/fetch/network.ts`) hands its `Request`'s signal — Node's under D — to the
 * native `fetch` it captured at install; installed before the runtime, this wrapper is what it
 * captures: a non-host signal becomes a host one that aborts with it (the reason passed through).
 */
export function installFetchBridge(host: Readonly<Record<string, unknown>>, resist: symbol): void {
  const g = globalThis as unknown as { fetch: typeof fetch };
  const nativeFetch = g.fetch;
  const HostController = host.AbortController as typeof AbortController;
  const HostSignal = host.AbortSignal as typeof AbortSignal;
  const apply = Reflect.apply;
  g.fetch = function fetch(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    let bridged = init;
    const signal = init?.signal as (AbortSignal & EventTarget) | null | undefined;
    if (signal != null && !(signal instanceof HostSignal)) {
      const ac = new HostController();
      if (signal.aborted) ac.abort(signal.reason);
      else
        signal.addEventListener('abort', () => ac.abort(signal.reason), {
          once: true,
          [resist]: true,
        } as AddEventListenerOptions);
      bridged = { ...init, signal: ac.signal };
    }
    return apply(nativeFetch, this, [input, bridged]) as Promise<Response>;
  } as typeof fetch;
}
