/**
 * Runtime backend selection for the VFS layer (ADR-0013).
 *
 * Browser Worker realms with sync-access-handle capability prefer OPFS for
 * persistence; everything else (Node, main windows, unsupported browsers)
 * uses memory.
 *
 * Realm-aware: even when OPFS is available on the main thread,
 * `OpfsFsSync` (sync side) only works inside a Worker — so wiring the
 * sync surface to OPFS must happen from the Worker that will call
 * `fs.readFileSync`, the same realm where `initBackend()` runs.
 */

import type { OpfsLayoutIssue, ReplicaAdmissionEvent } from './opfs-replica-types.ts';
import { OpfsFsSync } from './opfs-sync.ts';
import { acquireOpfsRoot } from './opfs.ts';
import {
  type VfsStorageOptions,
  captureVfsStorageOptions,
  validateStorageNamespace,
} from './storage-options.ts';
import { installMemoryFs, installOpfsFs } from './sync-mirror.ts';

export { type VfsStorageOptions, captureVfsStorageOptions, validateStorageNamespace };

/**
 * Returns `'opfs'` when this realm can host the paired sync OPFS backend,
 * otherwise `'memory'`. Pure — touches no global state.
 */
export function detectVfsBackend(): 'opfs' | 'memory' {
  return OpfsFsSync.isSupported() ? 'opfs' : 'memory';
}

/**
 * Wires the active backend in one call; both `syncMirror()` and
 * `asyncVfs()` then point at the selected (OPFS- or memory-paired) backend.
 */
export async function initializeBackend(
  options?: VfsStorageOptions,
  onAdmission?: (event: ReplicaAdmissionEvent) => void,
): Promise<{ backend: 'opfs' | 'memory'; layoutIssue?: OpfsLayoutIssue }> {
  const storage = captureVfsStorageOptions(options);
  if (storage?.persistence === 'ephemeral') {
    installMemoryFs();
    return { backend: 'memory' };
  }
  const choice = detectVfsBackend();
  let layoutIssue: OpfsLayoutIssue | undefined;
  if (choice === 'opfs') {
    const namespace = storage?.namespace;
    let root: FileSystemDirectoryHandle;
    try {
      const origin = await acquireOpfsRoot();
      root =
        namespace === undefined
          ? origin
          : await origin.getDirectoryHandle(namespace, { create: true });
    } catch (cause) {
      if (storage === undefined) throw cause;
      const native = cause instanceof Error ? cause : new Error(String(cause));
      throw Object.assign(
        new Error(`OPFS storage unavailable: ${native.name}: ${native.message}`, { cause: native }),
        {
          name: 'StorageUnavailableError',
          code: 'ERR_STORAGE_UNAVAILABLE',
        },
      );
    }
    if (storage === undefined) await installOpfsFs(root);
    else ({ layoutIssue } = await installOpfsFs(root, { layout: 'replica', onAdmission }));
  } else {
    if (storage !== undefined) {
      const missingWritable =
        typeof FileSystemFileHandle !== 'undefined' &&
        typeof FileSystemFileHandle.prototype.createWritable !== 'function';
      throw Object.assign(
        new Error(
          missingWritable
            ? 'OPFS is unavailable: FileSystemFileHandle.createWritable is required'
            : 'OPFS is unavailable in this realm',
        ),
        {
          name: 'StorageCapabilityError',
          code: 'ERR_STORAGE_CAPABILITY',
        },
      );
    }
    installMemoryFs();
  }
  return { backend: choice, ...(layoutIssue === undefined ? {} : { layoutIssue }) };
}

/** Stable public backend result; internal boot composition also retains diagnosis. */
export async function initBackend(options?: VfsStorageOptions): Promise<'opfs' | 'memory'> {
  return (await initializeBackend(options)).backend;
}
