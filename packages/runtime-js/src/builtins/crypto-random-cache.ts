import { deferPool, deferTick, deferTickThenPool } from '@riftydev/io';

/** Node's `randomCache` (6 KiB, six bytes a draw): whether a draw needs no pool refill. */
let cachedDraws = 0;
export function takeCachedDraw(sync: boolean): boolean {
  const cached = cachedDraws > 0;
  // A sync draw refills at once; an async one waits for the pool, which refills it too.
  if (!cached && sync) cachedDraws = 1024;
  else if (!cached) return false;
  cachedDraws -= 1;
  return cached;
}

/** A draw's callback: a tick over a cached one, else the pool refills the cache first. */
export function deferDraw(cached: boolean, answer: () => void): void {
  if (cached) deferTick(answer);
  else deferTickThenPool(answer);
}

/** A fill's callback: the pool's, but Node answers size 0 inside the call. */
export function deferFill(size: number, answer: () => void): void {
  deferPool(answer, size === 0 ? answer : undefined);
}
