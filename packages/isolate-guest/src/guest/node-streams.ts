/**
 * The guest realm's one stream core: Node v24.16.0's, generated (`@riftydev/io/streams/node`,
 * ADR-0575). The guest build puts this module in place of io's hand-written `streams/index.ts`
 * (`scripts/node-stream-core.mjs`): the same names, live bindings assigned by `createStreamCore` —
 * once, at the end of `setUp()`, over the globals the host has installed and before guest code. No
 * module of the bundle reads them while it loads.
 */
import { loadBuiltin } from '@riftydev/io';
import { coreBindings, createNodeStreamCore } from '@riftydev/io/streams/node';

type Module = Record<string, unknown>;

export let Readable: unknown;
export let Writable: unknown;
export let Duplex: unknown;
export let Transform: unknown;
export let PassThrough: unknown;
export let Stream: unknown;
export let pipeline: unknown;
export let finished: unknown;
export let compose: unknown;
export let addAbortSignal: unknown;
export let getDefaultHighWaterMark: unknown;
export let setDefaultHighWaterMark: unknown;
export let isReadable: unknown;
export let isWritable: unknown;
export let isErrored: unknown;
export let isDisturbed: unknown;

/**
 * `eventTarget`: this realm's own `internal/event_target` (ADR-0579), where `bindings.ts` has symbols
 * a host `EventTarget` ignores. Returns `stream/promises`.
 */
export function createStreamCore(eventTarget: object): Module {
  const { primordials, internalBinding, bind } = coreBindings();
  const load = createNodeStreamCore(
    primordials,
    internalBinding,
    (id) => (id === 'internal/event_target' ? eventTarget : bind(id)),
    loadBuiltin('process') as object,
  );
  Stream = load('stream');
  ({
    Readable,
    Writable,
    Duplex,
    Transform,
    PassThrough,
    pipeline,
    finished,
    compose,
    addAbortSignal,
    getDefaultHighWaterMark,
    setDefaultHighWaterMark,
    isReadable,
    isWritable,
    isErrored,
    isDisturbed,
  } = Stream as Module);
  return load('stream/promises') as Module;
}
