/** `spawn`'s `timeout`, `signal`, `killSignal` (Node 24.16.0 `lib/child_process.js` `spawn`). */

import { NotImplementedError, deferTick } from '@riftydev/io';
import { AbortError } from '../internal/abort-error.ts';
import type { ChildProcess } from './child_process-child.ts';

export interface SpawnLifetimeOptions {
  readonly timeout?: unknown;
  readonly signal?: unknown;
  readonly killSignal?: unknown;
}

function invalidType(name: string, expected: string, value: unknown): TypeError {
  return Object.assign(
    new TypeError(
      `The "${name}" property must be ${expected}. Received ${value === null ? 'null' : `type ${typeof value}`}`,
    ),
    { code: 'ERR_INVALID_ARG_TYPE' },
  );
}

/** Validated before the child starts, as Node's `validateTimeout` / `validateAbortSignal`. */
export function spawnLifetime(options: SpawnLifetimeOptions): (child: ChildProcess) => void {
  const { timeout, signal, killSignal } = options;
  if (
    timeout !== undefined &&
    (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 0)
  ) {
    throw Object.assign(
      new RangeError(
        `The value of "timeout" is out of range. It must be an unsigned integer. Received ${String(timeout)}`,
      ),
      { code: 'ERR_OUT_OF_RANGE' },
    );
  }
  if (
    signal !== undefined &&
    (signal === null || typeof signal !== 'object' || !('aborted' in signal))
  ) {
    throw invalidType('options.signal', 'an instance of AbortSignal', signal);
  }
  const abort = signal as AbortSignal | undefined;
  const timed = typeof timeout === 'number' && timeout > 0;
  if (!timed && abort === undefined) return () => {};
  if (
    killSignal !== undefined &&
    killSignal !== null &&
    killSignal !== 15 &&
    (typeof killSignal !== 'string' || killSignal.toUpperCase() !== 'SIGTERM')
  ) {
    throw new NotImplementedError(
      'child_process.spawn.killSignal',
      `a timeout or abort kill with ${String(killSignal)}; rifty kills with SIGTERM`,
    );
  }
  return (child) => {
    if (timed) {
      let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        timer = null;
        try {
          child.kill('SIGTERM');
        } catch (error) {
          child.emit('error', error);
        }
      }, timeout);
      child.once('exit', () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      });
    }
    if (abort === undefined) return;
    // Node: `if (child.kill(sig)) emit('error', AbortError)`, its 'exit' a later task. A
    // Worker child's kill reports 'exit' inside the call, so the live check comes first.
    const onAbort = (): void => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.emit('error', new AbortError(undefined, { cause: abort.reason }));
      try {
        child.kill('SIGTERM');
      } catch (error) {
        child.emit('error', error);
      }
    };
    if (abort.aborted) {
      deferTick(onAbort);
      return;
    }
    abort.addEventListener('abort', onAbort, { once: true });
    child.once('exit', () => abort.removeEventListener('abort', onAbort));
  };
}
