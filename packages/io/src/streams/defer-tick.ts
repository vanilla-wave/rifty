import { readBuiltinUncached } from '../builtin-registry.ts';

/**
 * Node's streams defer on `process.nextTick` (which queues nothing once the process
 * is exiting); a realm without a process uses a microtask.
 */
export function deferTick(callback: () => void): void {
  const process = readBuiltinUncached('process');
  if (typeof process?.nextTick === 'function') process.nextTick(callback);
  else queueMicrotask(callback);
}

/**
 * A `Readable` step Node defers on `process.nextTick`: here a microtask (rifty's async
 * iterator consumes in flowing mode between them, `backlog/runtime-js/readable-steps-on-microtasks`),
 * but, as there, none once the process is exiting (`process._exiting`).
 */
export function deferStep(callback: () => void): void {
  if (readBuiltinUncached('process')?._exiting === true) return;
  queueMicrotask(callback);
}
