export { createHostBridge, exitStatus } from './bridge.ts';
export type { HostBridge, HostHooks } from './bridge.ts';
export { GUEST_DIRS, IMPORT_GAP, NATURAL_EXIT, UNCOPYABLE_REJECTION } from './contract.ts';
export type { GuestEntry, GuestHost, HostFunctions } from './contract.ts';
export { FsSnapshotError, restoreFs, snapshotBudget, snapshotFs } from './snapshot.ts';
export type {
  FsSnapshotErrorCode,
  SnapshotFs,
  SnapshotOptions,
  SnapshotStat,
  SnapshotTemplate,
} from './snapshot.ts';
export {
  decodeLayeredState,
  layeredStateBudget,
  packTemplate,
  readLayeredState,
  templateIndex,
  writeLayeredState,
} from './template-layer.ts';
export type { PackEntry } from './template-layer.ts';
