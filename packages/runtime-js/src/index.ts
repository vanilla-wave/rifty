export { spawnRuntime } from './host.ts';
export type {
  EvalOptions,
  RuntimeController,
  RuntimeEvent,
  RuntimeFs,
  RuntimeOptions,
} from './host.ts';
export type {
  EvalRequest,
  EvalResult,
  FsReadEncoding,
  FsRequest,
  FsResult,
  HostMessage,
  SerializedRuntimeError,
  TelemetrySnapshot,
  WorkerMessage,
  RuntimeEffects,
  RuntimeFsDirent,
  RuntimeFsStat,
} from './protocol.ts';
// Telemetry DATA types only — the `diagnostic` event/message payload. The sink's
// mutation fns (recordX/snapshot/reset) stay internal.
export type { TelemetryEntry, TelemetryKind } from './telemetry/divergence-sink.ts';
export { registerBuiltin, isBuiltinSpecifier, listBuiltins } from './builtins/index.ts';
export type { BuiltinFactory } from './builtins/index.ts';
// Single source of truth for `process.version`/`release` identity (owner + spawned child).
// Exposed so the host (e.g. the playground's `node -v`) reports the SAME version
// the child's `process.version` does, never a drifting hardcode.
export { NODE_PROCESS_IDENTITY } from './builtins/process-identity.ts';
export { RIFTY_ACCOUNT, RIFTY_LOGIN_ENV } from './builtins/account.ts';
export {
  type EngineHeapReading,
  installEngineHeapStatistics,
} from './builtins/v8-heap-statistics.ts';
export {
  type ChildCommandExecutor,
  type ChildCommandExit,
  type ChildCommandIo,
  type ChildCommandLookup,
  type ChildCommandProgram,
  type ChildCommandStdio,
  installChildCommandExecutor,
} from './builtins/child_process-commands.ts';
export {
  classifyNodeInvocation,
  type NodeInvocation,
} from './node-cli-invocation.ts';
export { installRuntimeJsFsHandlers } from './ipc/fs-handlers.ts';
export {
  type ReadFileHeadSource,
  SyncRpcFsSync,
  installRemoteSyncFs,
  readFileHeadReplyOf,
} from './ipc/sync-rpc-fs.ts';
export type { SyncBinaryCall, SyncCall } from './ipc/sync-rpc-fs.ts';
export {} from './internal/worker-globals.ts';
export { FS_RPC_CHUNK } from './ipc/fs-rpc-protocol.ts';
export { installConsole, type ConsoleSink } from './repl/console.ts';
export {
  awaitDrain,
  drainProgramEntry,
  installEventLoopKeepalive,
  releaseNodeEvalDrainOwnership,
} from './internal/event-loop-keepalive.ts';
export { installFetchKeepalive } from './builtins/fetch-keepalive.ts';
export { installHostAsyncKeepalive } from './builtins/host-async-keepalive.ts';

export type { RuntimeProgressEvent, SnapshotProgress } from './protocol.ts';
