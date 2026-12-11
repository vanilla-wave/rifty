/**
 * `@riftydev/vfs/internal` — internal entry point for symbols that exist to
 * wire the runtime together but are NOT part of `@riftydev/vfs`'s stable
 * public surface.
 *
 * Imports from this entry point are only allowed from inside the rifty
 * workspace (no consumer outside the monorepo should rely on these). The
 * goal is to keep the public `@riftydev/vfs` API ({@link Vfs},
 * {@link OpfsVfs}, {@link MemoryVfs}, path helpers, error class) small and
 * stable while still letting other packages (runtime-js, shell, etc.)
 * reach the swap-in registry helpers.
 *
 * Promoting something from `internal` to the public surface is an
 * IRREVERSIBLE decision per CLAUDE.md (touches the public API between
 * packages). Demoting from public to `internal` is also IRREVERSIBLE
 * because consumers may import the name.
 */

export {
  setSyncMirror,
  setAsyncVfs,
  resetSyncMirror,
  installMemoryFs,
  installOpfsFs,
  createMemoryFs,
  MemoryFsSync,
  type MemoryNode,
  syncStore,
} from '../sync-mirror.ts';
export {
  type LinkMount,
  type LinkRealm,
  LinkResolvingFsSync,
  LinkResolvingVfs,
  type LinkViewOptions,
  linkStore,
  linkView,
  mountedLinkRealm,
} from '../links.ts';
export { MemoryBackend } from '../memory-backend.ts';
export {
  LayeredFsSync,
  type DescribedNode,
  type EntryTimes,
  type LayerRow,
  type TemplateEntry,
  type TemplateIndex,
} from '../layered-fs-sync.ts';
export { assertReadRange, assertWriteRange } from '../fs-sync.ts';
export { type AskedPath, askedPath, walkPath } from '../path.ts';
export { assertReadWindow } from '../errors.ts';

export { initializeBackend } from '../boot.ts';
export type { OpfsLayoutIssue } from '../opfs-replica-types.ts';
