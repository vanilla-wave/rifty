/**
 * The one way rifty code defers work that in Node is not a promise job (ADR-0557, PR #486):
 * - tick — `process.nextTick`: refused once `process._exiting`, read through the property;
 * - pool — a thread-pool completion (fs, async crypto);
 * - task — another completion the event loop delivers (handles, workers, children).
 *
 * A pool or task completion never comes once the process is ending: its loop has stopped.
 * Refused when scheduled — what was scheduled before an `exit()` is
 * `backlog/runtime-js/node-eval-work-queued-at-exit-runs`. Until then each is the microtask
 * it always was: no order changes here (the user's decision of 2026-11-29). A real promise
 * job keeps `queueMicrotask`, listed with its reason (`check:deferrals`).
 */
import { readBuiltinUncached } from './builtin-registry.ts';

let isEnding: (owner?: unknown) => boolean = () => false;

/** runtime-js: whether `owner`'s process (default: the active one) is ending. */
export function setProcessEndingProbe(probe: (owner?: unknown) => boolean): void {
  isEnding = probe;
}

/** Node's `nextTick` queues nothing now. */
export function tickRefused(): boolean {
  return !!readBuiltinUncached('process')?._exiting;
}

/** The process's event loop has stopped: it delivers no completion. */
export function loopStopped(owner?: unknown): boolean {
  return isEnding(owner);
}

export function deferTick(run: () => void): void {
  if (!tickRefused()) queueMicrotask(run);
}

/** `deferTick` for `destroy()`, where Node catches what reading `_exiting` throws: no tick then. */
export function deferDestroyTick(run: () => void): void {
  let refused = true;
  try {
    refused = tickRefused();
  } catch {}
  if (!refused) queueMicrotask(run);
}

/** `atEnd`: the submitted request's own effect, which Node's pool join completes. */
export function deferPool(run: () => void, atEnd?: () => void): void {
  if (!loopStopped()) queueMicrotask(run);
  else atEnd?.();
}

/** `owner`: the process the completion is delivered to, where it is not the active one. */
export function deferTask(run: () => void, owner?: unknown): void {
  if (!loopStopped(owner)) queueMicrotask(run);
}

/** A tick that submits a pool request (a file stream's open, its close): needs both. */
export function deferTickThenPool(run: () => void): void {
  if (!loopStopped()) deferTick(run);
}
