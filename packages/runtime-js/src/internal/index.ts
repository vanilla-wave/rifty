export {
  setRuntimeWorkerFsComposition,
  invalidateRuntimeWorkerModules,
} from './worker-fs-composition.ts';
export { installNoCoiChildFsOwner, NO_COI_CHILD_NAME } from '../ipc/no-coi-child-transport.ts';
export { installNoCoiChildWorker } from '../ipc/no-coi-child-worker.ts';
export { installConsole } from '../repl/console.ts';
// Node's error text pieces, for host-side Node-shaped modules (isolate guest, ADR-0557 §6).
export { describeReceived, invalidArgTypeMessage } from './node-received.ts';
// Node's default `Error.prepareStackTrace` in a realm the host creates (ADR-0581).
export { installRealmStackHook } from './error-stack-hook.ts';
export { inspect } from '../repl/inspect.ts';
export { ZLIB_CODES, ZLIB_CONSTANTS } from '../builtins/zlib-constants.ts';
export { format } from '../builtins/util.ts';
export { setDefaultProcessOutputSink } from '../builtins/process-stdio-writer.ts';
// The runtime's own first terminal signal: identity, so a host cannot be fooled
// by a guest-thrown lookalike (isolate host, ADR-0557 §5).
export {
  beginNodeProcessNaturalExit,
  exitNodeProcessNaturally,
  fatalReportText,
  installNodeFatalReport,
  fatalStatusAfterReport,
  readNodeProcessTerminal,
  terminateNodeProcess,
} from '../builtins/process-lifecycle-events.ts';
export {
  handleRealmUncaughtError,
  handleRealmUnhandledRejection,
} from './event-loop-keepalive.ts';
export { captureTimerBoundary, clearTimersSince } from '../builtins/timers.ts';
export { ref, unref } from './event-loop-keepalive.ts';
export { installedProxyIdentity, proxyIdentity } from './proxy-identity.ts';
export { createRuntimeFs } from '../host-fs.ts';
export {
  projectPath,
  validateProjectOptions,
  validateCommandInput,
} from '../host-project-inputs.ts';
export {
  handleWorkerFsRequest,
  checkedRuntimeFsFlush,
  normalizeRuntimeFsPath,
  serializeRuntimeError,
} from '../worker-fs-rpc.ts';
export { spawnToolchainRuntime } from '../host.ts';
export { captureRuntimeStartupOptions } from './worker-startup-options.ts';
export { activeRefs, takeUnhandledRejection } from './event-loop-keepalive.ts';
export { markSharedRealm } from './pending-imports.ts';
export { isNodeProcessExiting, terminateFatal } from '../builtins/process-lifecycle-events.ts';
export { createModuleLoaderWithBuiltinOverrides } from '../module-loader/loader.ts';
export { transformCjsSource } from '../module-loader/cjs.ts';
export { captureCjsLexerWebAssembly } from '../module-loader/cjs-static-exports.ts';
export { isIsolatedCjsBody } from '../module-loader/cjs-template-cache.ts';
export { detectJavaScriptKind } from '../module-loader/resolver-profile.ts';
export {
  type CachedCjsTransform,
  type CjsTemplateCacheLookup,
  setCjsTemplateCache,
} from '../module-loader/cjs-template-cache.ts';
export { captureNodeProcessGlobals } from './node-process-globals.ts';
export {
  claimSandboxToolchainResidentTransition,
  releaseSandboxToolchainResidentTransition,
} from './sandbox-toolchain-realm.ts';
export type {
  RuntimeToolchain,
  ToolchainRuntimeController,
  RuntimeCommandCall,
  RuntimeCommandObserver,
  ToolchainRuntimeOptions,
} from '../host.ts';
export { SANDBOX_TOOLCHAIN_PROTOCOL } from '../protocol.ts';
export type {
  ToolchainHostMessage,
  ToolchainActivationState,
  ToolchainInstallRequest,
  ToolchainOpenRequest,
  ToolchainSnapshotSource,
  ToolchainApplySnapshotRequest,
  ToolchainRequest,
  ToolchainRecoveryFile,
  ToolchainRecoveryLink,
  ToolchainResult,
  ToolchainResultValue,
  ToolchainRunBinRequest,
  ToolchainStartBinRequest,
  ToolchainRuntimeBinding,
  ToolchainWorkerMessage,
  FsOperation,
  ToolchainProjectOptions,
  ToolchainCommandInput,
  ToolchainCommandResult,
  RuntimeEffects,
} from '../protocol.ts';

export type { RuntimeProgressEvent, SnapshotProgress } from '../protocol.ts';
export { setFileBackedBlobScope } from '../builtins/fs-file-backed-blob.ts';
export {
  installWebAssemblyHold,
  maskSource,
  wrapFunction,
  wrapMethod,
} from '../builtins/host-async-hold.ts';
export { bindNodeAborted } from '../builtins/util-aborted.ts';
export { captureUtilTypesIntrinsics } from '../builtins/util-types.ts';
