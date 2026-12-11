/**
 * The consumer realm's copy of the guest FS and its snapshot codec (ADR-0567,
 * ADR-0568 §2) and the host-function value codec (ADR-0591 §5): built to `dist/codec.js` by `scripts/build-runtime.mjs`, so the
 * packed host carries it with no `@riftydev/*` dependency.
 */
import { decodeLayeredState as decode } from '@riftydev/isolate-guest';
import { LayeredFsSync, MemoryFsSync, askedPath, linkView } from '@riftydev/vfs/internal';

export { LayeredFsSync, MemoryFsSync, askedPath, linkView };
/** A run's layered state over `index` (ADR-0572 §5), as a new host FS. */
export const decodeLayeredState = (
  index: Parameters<typeof decode>[1],
  bytes: Uint8Array,
  options: { maxBytes: number },
): LayeredFsSync => decode({ LayeredFsSync, MemoryFsSync }, index, bytes, options);
export {
  FsSnapshotError,
  HostValueRefusal,
  MAX_HOST_CALLS,
  MAX_HOST_VALUE_BYTES,
  decodeHostValue,
  encodeHostValue,
  GUEST_DIRS,
  layeredStateBudget,
  packTemplate,
  restoreFs,
  snapshotBudget,
  snapshotFs,
  templateIndex,
  writeLayeredState,
} from '@riftydev/isolate-guest';
export { readDepSnapshotManifest, readDepSnapshotTar } from '@riftydev/npm-client/internal';
