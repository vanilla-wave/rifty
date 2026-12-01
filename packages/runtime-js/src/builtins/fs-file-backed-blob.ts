/** `fs.openAsBlob`'s blob: Node reads it from the file, on the pool, so a realm can tell it apart. */
let scope = <T>(build: () => T): T => build();

export function setFileBackedBlobScope(next: typeof scope): void {
  scope = next;
}

/**
 * Copied into a fresh ArrayBuffer-backed view: the VFS bytes may be SharedArrayBuffer-backed
 * (OPFS mode), which `Blob` cannot hold (Blob copies the bytes regardless). `globalThis.`: an
 * unbound `Blob` makes esbuild rename the isolate guest's `class Blob` (ADR-0578).
 */
export const fileBackedBlob = (bytes: Uint8Array, type: string): Blob =>
  scope(() => new globalThis.Blob([new Uint8Array(bytes)], { type }));
