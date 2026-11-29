import { readBuiltinUncached } from '../builtin-registry.ts';

/**
 * Node defers this stream step on `process.nextTick` (`resume_`, `nReadingNextTick`,
 * `emitReadable_`, `endReadableNT`, `maybeReadMore_`, `emitCloseNT`), which queues
 * nothing once `process._exiting`; rifty's steps stay microtasks
 * (`backlog/runtime-js/readable-steps-on-microtasks`).
 */
export function nodeTickRefused(): boolean {
  return Boolean(readBuiltinUncached('process')?._exiting);
}
