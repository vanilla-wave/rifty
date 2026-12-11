/**
 * Shared `SharedArrayBuffer.prototype.byteLength` getter capture & snapshot-build state for
 * `@riftydev/io` (`buffer.ts`, `streams/node/bindings.ts`, `events/bindings.ts`).
 */
const getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
const reflectApply = Reflect.apply;
const emptyArgs: readonly unknown[] = [];
const rootGlobal = globalThis as {
  SharedArrayBuffer?: unknown;
  __riftySnapshotMode?: boolean;
};

export type ByteLengthGetter = (this: unknown) => number;

function readGetter(): ByteLengthGetter | undefined {
  const sab = rootGlobal.SharedArrayBuffer;
  return typeof sab === 'function'
    ? (getOwnPropertyDescriptor((sab as { prototype: object }).prototype, 'byteLength')?.get as
        | ByteLengthGetter
        | undefined)
    : undefined;
}

let sabByteLengthGetter: ByteLengthGetter | undefined = /* @__PURE__ */ readGetter();
let buildingSnapshot = rootGlobal.__riftySnapshotMode === true;

/** `1` while evaluating inside `ivm.Isolate.createSnapshot`, `0` otherwise. */
export function isBuildingSnapshot(): 0 | 1 {
  return buildingSnapshot ? 1 : 0;
}

/** Clear the snapshot-build flag right before `createSnapshot` finishes. */
export function endSnapshotBuild(): void {
  buildingSnapshot = false;
}

/** Re-capture `SharedArrayBuffer.prototype.byteLength` after V8 snapshot restore, before guest code. */
export function captureIoSharedArrayBuffer(): void {
  buildingSnapshot = false;
  sabByteLengthGetter = readGetter();
}

/** True when `value` carries the `SharedArrayBuffer` internal slot (safe across realms). */
export function hasSharedArrayBufferSlot(value: unknown): boolean {
  if (sabByteLengthGetter === undefined || typeof value !== 'object' || value === null) {
    return false;
  }
  try {
    reflectApply(sabByteLengthGetter, value, emptyArgs);
    return true;
  } catch {
    return false;
  }
}
