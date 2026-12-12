/**
 * Node's transfer mode (`internal/worker/js_transferable` `markTransferMode`; the
 * `transfer_mode_private_symbol` V8 hides from JS): a WeakMap, since a JS symbol property would be
 * visible. Written by the classes Node marks (rifty's `FileHandle`; the isolate guest's Node files),
 * read by the isolate guest's `structuredClone`; no browser-host reader.
 */
export const kDisallowCloneAndTransfer = 0;
export const kTransferable = 1;
export const kCloneable = 2;

const apply = Reflect.apply;
const modes = new WeakMap<object, number>();
const get = WeakMap.prototype.get;
const set = WeakMap.prototype.set;

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function';

/** Node's `markTransferMode(obj, cloneable, transferable)`. */
export function markTransferMode(obj: unknown, cloneable = false, transferable = false): void {
  if (!isObjectLike(obj)) return;
  let mode = kDisallowCloneAndTransfer;
  if (cloneable) mode |= kCloneable;
  if (transferable) mode |= kTransferable;
  apply(set, modes, [obj, mode]);
}

/** The mode `obj` carries (own, never inherited, as a private symbol); `undefined`: none. */
export function transferModeOf(obj: unknown): number | undefined {
  return isObjectLike(obj) ? (apply(get, modes, [obj]) as number | undefined) : undefined;
}

/** Node's `markAsUncloneable`: `obj[transfer_mode_private_symbol] &= ~kCloneable`. */
export function markAsUncloneable(obj: unknown): void {
  if (!isObjectLike(obj)) return;
  apply(set, modes, [obj, (transferModeOf(obj) ?? 0) & ~kCloneable]);
}
