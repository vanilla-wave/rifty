export { createHostBridge, exitStatus } from './bridge.ts';
export type { HostBridge, HostHooks } from './bridge.ts';
export {
  GUEST_DIRS,
  IMPORT_GAP,
  NATURAL_EXIT,
  NEEDS_EVAL_TS,
  UNCOPYABLE_REJECTION,
} from './contract.ts';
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
  templateIndex,
  templateIndexAsync,
  writeLayeredState,
} from './template-layer.ts';
export type { PackEntry } from './template-layer.ts';
export {
  HostValueMalformed,
  HostValueRefusal,
  MAX_HOST_CALLS,
  MAX_HOST_DEPTH,
  MAX_HOST_VALUE_BYTES,
  decodeHostValue,
  encodeHostValue,
} from './host-values.ts';
