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
