/**
 * `node:events` — Node v24.16.0's `lib/events.js`, generated in `@riftydev/io` (`events/`,
 * backlog runtime-js/events-static-surface). Consumers importing this path get the same object.
 */
import { EventEmitter } from '@riftydev/io';

export { EventEmitter };
export const {
  once,
  on,
  addAbortListener,
  getEventListeners,
  getMaxListeners,
  setMaxListeners,
  listenerCount,
} = EventEmitter;
export default EventEmitter;
