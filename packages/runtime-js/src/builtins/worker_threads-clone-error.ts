/**
 * A native clone refusal (`postMessage`, `structuredClone`) as Node's `worker_threads` reports it.
 * Chromium prefixes `Failed to execute '<op>' on '<interface>': ` and words an untransferred
 * MessagePort its own way; V8's texts (`f() {} could not be cloned.`, a detached ArrayBuffer)
 * are Node's. A platform object Chromium refuses (`URL`, `TextEncoder`, `AbortSignal`, …) Node
 * clones as a plain object or refuses as `Cannot clone object of unsupported type.`: a named gap.
 * Any other error (a guest getter's throw) passes unchanged.
 */

import { NotImplementedError } from '@riftydev/io';

const DOMExceptionClass = globalThis.DOMException;
const BLINK_PREFIX = /^Failed to execute '[^']*' on '[^']*': /u;
const BLINK_PORT_NOT_TRANSFERRED =
  'A MessagePort could not be cloned because it was not transferred.';
const NODE_PORT_NOT_LISTED =
  'Object that needs transfer was found in message but not listed in transferList';
/** Blink's platform-object refusal; Node never words one so (ADR-0448's `host-object`). */
const BLINK_HOST_OBJECT = /^[A-Za-z]\w* object could not be cloned\.$/u;
/** A port this realm never recorded, moved earlier: only the native call knows (`isDetachedMessagePort`). */
const BLINK_PORT_NEUTERED = /^Port at index \d+ is already neutered\.$/u;
const NODE_PORT_DETACHED = 'MessagePort in transfer list is already detached';

/** Node's text for a native clone or transfer refusal; any other error unchanged. */
export function nodeCloneError(error: unknown, surface: string): unknown {
  if (
    !(error instanceof DOMExceptionClass) ||
    error.name !== 'DataCloneError' ||
    typeof error.message !== 'string'
  ) {
    return error;
  }
  const text = error.message.replace(BLINK_PREFIX, '');
  if (text === BLINK_PORT_NOT_TRANSFERRED)
    return new DOMExceptionClass(NODE_PORT_NOT_LISTED, 'DataCloneError');
  if (BLINK_PORT_NEUTERED.test(text))
    return new DOMExceptionClass(NODE_PORT_DETACHED, 'DataCloneError');
  if (BLINK_HOST_OBJECT.test(text)) {
    return new NotImplementedError(
      `${surface}.host-object`,
      'Node clones this platform object by its own rules',
    );
  }
  return text === error.message ? error : new DOMExceptionClass(text, 'DataCloneError');
}
