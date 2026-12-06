/**
 * ADR-0573: Node's `internalBinding('zlib')` deflate family over the committed `zlib.wasm`, which
 * compiles on the first operation that needs it (a write, `params`, `reset`, `crc32`), never at load.
 * Importers: the isolate guest's stream core alone (`check:arch` `zlib-engine-reaches-the-isolate-guest-only`).
 */
import { ZlibEngine } from './engine';
import { type ScheduleWork, type ZlibBinding, createZlibBinding } from './handle';
import { zlibWasmBytes } from './wasm-bytes';

export type { ScheduleWork, ZlibBinding } from './handle';

/** An async write's turns (Node: the thread pool, then the loop): `schedule` its work, `complete` its callback. */
export function createNodeZlibBinding(schedule: ScheduleWork, complete: ScheduleWork): ZlibBinding {
  return createZlibBinding(() => new ZlibEngine(zlibWasmBytes()), schedule, complete);
}
