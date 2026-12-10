/**
 * ADR-0573: Node's `internalBinding('zlib')` deflate family over the committed `zlib.wasm`, which
 * compiles on the first operation that needs it (a write, `params`, `reset`, `crc32`), never at load.
 * Importers: the isolate guest's stream core and its URL engine (`check:arch`
 * `zlib-engine-reaches-the-isolate-guest-only`).
 */
import { ZlibEngine } from './engine';
import { type ScheduleWork, type ZlibBinding, createZlibBinding } from './handle';
import { zlibModule } from './wasm-bytes';

export type { ScheduleWork, ZlibBinding } from './handle';
/** The isolate guest's URL engine inflates ada.wasm with zlib.wasm (ADR-0590). */
export { captureZlibWebAssembly, decodeBase64, zlibModule } from './wasm-bytes';

/** An async write's turns (Node: the thread pool, then the loop): `schedule` its work, `complete` its callback. */
export function createNodeZlibBinding(schedule: ScheduleWork, complete: ScheduleWork): ZlibBinding {
  return createZlibBinding(() => new ZlibEngine(zlibModule), schedule, complete);
}
