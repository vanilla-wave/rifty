/**
 * A native clone refusal (`postMessage`, `structuredClone`) as Node's `worker_threads` reports it.
 * Chromium prefixes `Failed to execute '<op>' on '<interface>': ` and words an untransferred
 * MessagePort its own way; V8's texts (`f() {} could not be cloned.`, a detached ArrayBuffer)
 * are Node's. Any other error (a guest getter's throw) passes unchanged.
 */

import { NotImplementedError } from '@riftydev/io';

const DOMExceptionClass = globalThis.DOMException;
const MessagePortClass = globalThis.MessagePort;
const BLINK_PREFIX = /^Failed to execute '[^']*' on '[^']*': /u;
const BLINK_PORT_NOT_TRANSFERRED =
  'A MessagePort could not be cloned because it was not transferred.';
const NODE_PORT_NOT_LISTED =
  'Object that needs transfer was found in message but not listed in transferList';

/** Node's two list forms: an iterable, or `{ transfer }`. Read on the refusal path only. */
function listsMessagePort(transferList: unknown): boolean {
  const list =
    typeof transferList === 'object' && transferList !== null && !(Symbol.iterator in transferList)
      ? (transferList as { transfer?: unknown }).transfer
      : transferList;
  if (typeof list !== 'object' || list === null || !(Symbol.iterator in list)) return false;
  for (const item of list as Iterable<unknown>) if (item instanceof MessagePortClass) return true;
  return false;
}

/**
 * `transferList` is the caller's; rifty drops it (`runtime-js/worker-threads-post-message-transfer-list`),
 * so a port the caller listed reaches the clone untransferred: that refusal is rifty's, never Node's.
 * A list naming no port leaves the message's port unlisted: Node's refusal.
 */
export function nodeCloneError(error: unknown, transferList: unknown, surface: string): unknown {
  if (
    !(error instanceof DOMExceptionClass) ||
    error.name !== 'DataCloneError' ||
    typeof error.message !== 'string'
  ) {
    return error;
  }
  const text = error.message.replace(BLINK_PREFIX, '');
  if (text === BLINK_PORT_NOT_TRANSFERRED) {
    if (listsMessagePort(transferList)) {
      return new NotImplementedError(
        `${surface}.transferList.MessagePort`,
        'a MessagePort in a kernel worker_threads transferList is not carried',
      );
    }
    return new DOMExceptionClass(NODE_PORT_NOT_LISTED, 'DataCloneError');
  }
  return text === error.message ? error : new DOMExceptionClass(text, 'DataCloneError');
}
