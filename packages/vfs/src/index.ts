/**
 * Public surface of `@riftydev/vfs`. Anything callers should be able to import
 * by name from `@riftydev/vfs` lives here; runtime-wiring helpers
 * (`setSyncMirror`, `MemoryBackend`, etc.) live under `@riftydev/vfs/internal`
 * and are NOT considered stable across versions.
 */
export type { Vfs, VfsStat, VfsDirent, VfsErrorCode } from './types.ts';
export { VfsError, NotImplementedError } from './errors.ts';
export { MemoryVfs } from './memory.ts';
export { OpfsVfs } from './opfs.ts';
export { OpfsFsSync } from './opfs-sync.ts';
export { OpfsPreloadError } from './opfs-preload.ts';
export type { FlushOptions, PersistFailure, PersistFailureReport } from './opfs-sync.ts';
export type { FlushProgressSnapshot } from './opfs-drain-scheduler.ts';
export {
  joinPath,
  normalizePath,
  dirname,
  basename,
  extname,
  isAbsolute,
  segments,
} from './path.ts';
export { syncMirror, syncStore, asyncVfs } from './sync-mirror.ts';
export {
  type InterpreterLine,
  isNodeInterpreter,
  parseInterpreterLine,
  splitEnvArguments,
} from './interpreter-line.ts';
export type { FsSync } from './sync-mirror.ts';
export {
  detectVfsBackend,
  initBackend,
  captureVfsStorageOptions,
  validateStorageNamespace,
} from './boot.ts';
export type { VfsStorageOptions } from './boot.ts';
export {
  guardVfsMutations,
  type VfsMutationGuard,
  type VfsMutationIntent,
} from './mutation-intent.ts';

export type { FsStat, StatMetadata } from './stat-metadata.ts';
export { LINK_HOPS } from './stat-metadata.ts';
