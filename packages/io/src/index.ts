/**
 * `@riftydev/io` — shared primitives layer.
 *
 * Per ADR-0012, this package owns the Node-compatible primitives consumed by
 * `@riftydev/runtime-js`, `@riftydev/kernel`, and `@riftydev/net`:
 *   - `NotImplementedError` for loud, structured "not yet" stubs.
 *   - `EventEmitter`: Node v24.16.0's `lib/events.js`, generated (`events/`).
 *   - `Buffer` factory + per-instance method patching.
 *   - Stream primitives: `Readable`, `Writable`, `Duplex`, `Transform`,
 *     `PassThrough`, plus `pipeline` and `finished` helpers.
 *   - `node:` builtin registry (`registerBuiltin` / `loadBuiltin` /
 *     `isBuiltinSpecifier` / `listBuiltins`) — see ADR-0035.
 *   - Preview-protocol addressing primitives (`PREVIEW_PREFIX_RE`,
 *     `PREVIEW_LOCAL_HOST`, `synthesizePreviewUrl`, `parsePreviewPath`) —
 *     see ADR-0036.
 *
 * Higher layers re-export these through their Node-shape adapters (e.g.
 * `runtime-js/src/builtins/{events,buffer,stream}.ts`).
 */

export { NotImplementedError } from './errors.ts';
export {
  EventEmitter,
  captureEventEmitterListenerScope,
  kEnhanceStackBeforeInspector,
  retireEventEmitterListeners,
} from './event-emitter.ts';
export { bindNodeEventTarget, bindNodeEventsUtil } from './events/bindings.ts';
export {
  type Primordials,
  type SafeMapLike,
  primordials,
} from './primordials/node-primordials.ts';
export { bindNodeEventTargetSymbols, resistingOnceOptions } from './node-event-target-symbols.ts';
export {
  Buffer,
  getInspectMaxBytes,
  setInspectMaxBytes,
  isUtf8,
  isAscii,
  unpooledConcat,
  unpooledCopy,
  unpooledFromString,
} from './buffer.ts';
export { bufferConstants, kMaxLength, kStringMaxLength } from './buffer-limits.ts';
export { transcode } from './buffer-transcode.ts';
export {
  installTransferGuard,
  isMarkedAsUntransferable,
  markAsUntransferable,
} from './untransferable.ts';
export {
  kCloneable,
  kDisallowCloneAndTransfer,
  kTransferable,
  markAsUncloneable,
  markTransferMode,
  transferModeOf,
} from './transfer-mode.ts';
export type { Buffer as BufferType, BufferLike, Encoding } from './buffer.ts';
// ADR-0082: zero-copy bytes→string decode on the public surface. Lets text
// reads (e.g. runtime-js fs) skip the throwaway full-buffer Buffer.from copy.
export { decode as bytesToString } from './buffer-codec.ts';
// Node's `normalizeEncoding` name table + its ERR_UNKNOWN_ENCODING, for `string_decoder`.
export {
  normalizeEncoding,
  setEncodingNameFormat,
  setReceivedInspect,
  unknownEncodingError,
} from './buffer-codec.ts';
export type { CanonicalEncoding } from './buffer-codec.ts';
export {
  Readable,
  Writable,
  Duplex,
  Transform,
  PassThrough,
  Stream,
  pipeline,
  pipelinePromise,
  finished,
  compose,
  addAbortSignal,
  getDefaultHighWaterMark,
  setDefaultHighWaterMark,
  isReadable,
  isWritable,
  isErrored,
  isDisturbed,
  type ReadableOptions,
  type ReadableFromWebOptions,
  type AsyncHelperOptions,
  type WritableOptions,
  type WritableFromWebOptions,
  type WriteChunk,
  type DuplexOptions,
  type DuplexFromWebOptions,
  type TransformOptions,
} from './streams/index.ts';
export {
  admitPool,
  admitTask,
  admitTick,
  deferPool,
  deferTask,
  deferTick,
  deferTickThenPool,
  setProcessEndingProbe,
} from './deferral.ts';
export {
  registerBuiltin,
  isBuiltinSpecifier,
  isNodeBuiltinSpecifier,
  loadBuiltin,
  listBuiltins,
  type BuiltinFactory,
} from './builtin-registry.ts';
export {
  DEFAULT_PREVIEW_PREFIX,
  PREVIEW_PREFIX_RE,
  PREVIEW_LOCAL_HOST,
  normalizePreviewPrefix,
  previewPrefixPattern,
  buildPreviewPath,
  synthesizePreviewUrl,
  parsePreviewPath,
} from './preview-protocol.ts';
export { HOST_BROADCAST_CHANNEL, openHostBroadcastChannel } from './host-broadcast-channel.ts';
export {
  HOST_FETCH,
  NODE_NETWORK_FETCH,
  fetchHost,
  fetchNodeNetwork,
  type NodeNetworkFetch,
} from './host-fetch.ts';
