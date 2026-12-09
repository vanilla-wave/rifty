/**
 * The consumer realm's copy of the guest FS and its snapshot codec (ADR-0567,
 * ADR-0568 §2): built to `dist/codec.js` by `scripts/build-runtime.mjs`, so the
 * packed host carries it with no `@riftydev/*` dependency.
 */
import { decodeLayeredState as decode } from '@riftydev/isolate-guest';
import { LayeredFsSync, MemoryFsSync, linkView } from '@riftydev/vfs/internal';

export { LayeredFsSync, MemoryFsSync, linkView };
/** A run's layered state over `index` (ADR-0572 §5), as a new host FS. */
export const decodeLayeredState = (
  index: Parameters<typeof decode>[1],
  bytes: Uint8Array,
  options: { maxBytes: number },
): LayeredFsSync => decode({ LayeredFsSync, MemoryFsSync }, index, bytes, options);
export {
  FsSnapshotError,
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
