/**
 * Node's tick loop over the host's calls (ADR-0587). runtime-js's `nextTick` queue, unarmed in this
 * bundle (`scripts/next-tick-loop.mjs` binds it here), drains as Node's callback scope closes (R1):
 * a host call into the guest, or a host callback the runtime delivers from a microtask
 * (`runNodeCallback`: an fs completion), a natural exit's `'exit'` listeners — each the outermost
 * scope. A tick queued outside every scope (a promise job), or left by a scope that threw, tells the
 * host, which re-enters once the checkpoint is over (R2).
 */
let drain: () => void = () => {};
let signal: () => void = () => {};
let close: (drain: () => void) => void = (run) => run();
/** Scopes open, the drain of the outermost included. */
let depth = 0;
/**
 * A tick is queued since the last drain. A scope with none closes without a step: nothing is
 * allocated between a rejection its callback made and isolated-vm reading it (a young GC there takes
 * the promise: `distribution/isolate-host-unhandled-rejection-lost-to-gc`).
 */
let waiting = false;

export function bindTickQueue(ticks: () => void): void {
  drain = ticks;
}

/** The queue went from empty to one tick (process.ts). */
export function firstTickQueued(): void {
  waiting = true;
  if (depth === 0) signal();
}

/** `queued`: a tick outside every scope. `closing`: how the outermost scope runs the drain. */
export function onTicks(queued: () => void, closing: (drain: () => void) => void): void {
  signal = queued;
  close = closing;
}

/**
 * `body`, then, if no scope encloses it, every tick queued. A throw of `body` drains nothing: its
 * handler runs first, the ticks after it, from the host.
 */
export function callbackScope(body: () => void): void {
  depth++;
  let returned = false;
  try {
    body();
    returned = true;
  } finally {
    try {
      if (depth === 1 && waiting && returned) {
        close(drain);
        waiting = false;
      } else if (depth === 1 && waiting) signal();
    } finally {
      depth--;
    }
  }
}
