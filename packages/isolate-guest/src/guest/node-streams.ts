/**
 * The guest realm's one stream core: Node v24.16.0's, generated (`@riftydev/io/streams/node`,
 * ADR-0575). The guest build puts this module in place of io's hand-written `streams/index.ts`
 * (`scripts/node-stream-core.mjs`): the same names, live bindings assigned by `createStreamCore` —
 * once, at the end of `setUp()`, over the globals the host has installed and before guest code. No
 * module of the bundle reads them while it loads. Being io's `streams/index.ts`, this module loads in
 * the middle of io's index: what it imports must not reach io back and run at load (runtime-js's
 * timers does: its process lifecycle sets io's exit probe before io's `deferral.ts` initialises it,
 * which then resets it — PR #586). Such a dependency is handed to `createStreamCore`.
 */
import { loadBuiltin, primordials } from '@riftydev/io';
import { coreBindings, createNodeStreamCore } from '@riftydev/io/streams/node';
import { type ScheduleWork, createNodeZlibBinding } from '@riftydev/runtime-js/zlib-engine';
import { notImplemented } from './loud.ts';
import { defineFsStreams, fsForStreams } from './node-fs-streams.ts';

type Module = Record<string, unknown>;

const { ReflectConstruct } = primordials as unknown as {
  ReflectConstruct: typeof Reflect.construct;
};
/**
 * Web streams are ceilings here (ADR-0557): `toWeb` constructs the global as it is at the call — the
 * ceiling, or the guest's own (a polyfill) — as rifty's streams did. Node's are captured at creation.
 */
const WEB: Readonly<Record<string, readonly string[] | undefined>> = {
  __proto__: null as never,
  'internal/webstreams/readablestream': ['ReadableStream'],
  'internal/webstreams/writablestream': ['WritableStream'],
  'internal/webstreams/queuingstrategies': ['ByteLengthQueuingStrategy', 'CountQueuingStrategy'],
};
/** The strategies' `size`, for a guest that set the streams and not these (a partial polyfill). */
const SIZE: Readonly<Record<string, ((chunk: ArrayBufferView) => number) | undefined>> = {
  __proto__: null as never,
  ByteLengthQueuingStrategy: (chunk) => chunk.byteLength,
  CountQueuingStrategy: () => 1,
};
const live = (name: string): unknown => {
  const globals = globalThis as unknown as Record<string, never>;
  const size = SIZE[name];
  const ceiling = globals[name];
  return class {
    constructor(...args: { highWaterMark: number }[]) {
      const now = globals[name];
      // biome-ignore lint/correctness/noConstructorReturn: the instance is the global's own.
      return size !== undefined && (now === ceiling || now === undefined)
        ? { highWaterMark: args[0]?.highWaterMark, size }
        : ReflectConstruct(now as never, args);
    }
  };
};

export let Readable: unknown;
export let Writable: unknown;
export let Duplex: unknown;
export let Transform: unknown;
export let PassThrough: unknown;
export let Stream: unknown;
export let pipeline: unknown;
export let finished: unknown;
/** io's `stream/promises.pipeline`: here Node's own. */
export let pipelinePromise: unknown;
export let compose: unknown;
export let addAbortSignal: unknown;
export let getDefaultHighWaterMark: unknown;
export let setDefaultHighWaterMark: unknown;
export let isReadable: unknown;
export let isWritable: unknown;
export let isErrored: unknown;
export let isDisturbed: unknown;
let load: ((id: string) => unknown) | undefined;

/** An async zlib write's turns: `work` in an immediate, `completion` in an I/O completion turn. */
export interface ZlibTurns {
  readonly work: ScheduleWork;
  readonly completion: ScheduleWork;
}

/**
 * Node's `internalBinding('zlib')` (ADR-0573): the deflate family and `crc32` on the engine. An async
 * write takes async fs's turns (`fs-io-turn.ts`, Node's pool round trip): its work in an immediate,
 * its callback in the next I/O completion turn; serial, no pool (compat isolate-host.md). Brotli and
 * zstd: no engine — their handles are named gaps, after Node's option validation.
 */
function zlibBinding(turns: ZlibTurns): unknown {
  const gap = (stream: string) =>
    class {
      constructor() {
        throw notImplemented(
          `isolate-host.zlib.${stream}`,
          'no engine; backlog runtime-js/zlib-brotli-zstd',
        );
      }
    };
  return {
    ...createNodeZlibBinding(turns.work, turns.completion),
    BrotliEncoder: gap('BrotliCompress'),
    BrotliDecoder: gap('BrotliDecompress'),
    ZstdCompress: gap('ZstdCompress'),
    ZstdDecompress: gap('ZstdDecompress'),
  };
}

/** `require('zlib')`: Node's `lib/zlib.js` from the core, evaluated at the first require. */
export const loadZlib = (): Record<string, unknown> =>
  (load as (id: string) => Record<string, unknown>)('zlib');

/**
 * `eventTarget`: this realm's own `internal/event_target` (ADR-0579), where `bindings.ts` has symbols
 * a host `EventTarget` ignores. `filePromises`: runtime-js's `{ FileHandle, kRef, kUnref }`, Node's
 * `internal/fs/promises` for `importFd` (a stream over a handle). Returns `stream/promises`.
 */
export function createStreamCore(
  eventTarget: object,
  zlibTurns: ZlibTurns,
  filePromises: object,
): Module {
  const { internalBinding, bind } = coreBindings();
  const internalBindingHere = (id: string): unknown =>
    id === 'zlib' ? zlibBinding(zlibTurns) : internalBinding(id);
  const fs = loadBuiltin('fs') as object;
  const streamsFs = fsForStreams(fs);
  const bindHere = (id: string): unknown => {
    if (id === 'internal/event_target') return eventTarget;
    if (id === 'fs') return streamsFs;
    if (id === 'internal/fs/promises') return filePromises;
    const bound = bind(id) as Module;
    const classes = WEB[id];
    if (classes === undefined) return bound;
    const here: Module = { ...bound };
    for (let i = 0; i < classes.length; i++)
      here[classes[i] as string] = live(classes[i] as string);
    return here;
  };
  const core = createNodeStreamCore(
    internalBindingHere,
    bindHere,
    loadBuiltin('process') as object,
  );
  load = core;
  Stream = core('stream');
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
  defineFsStreams(fs, core('internal/fs/streams') as Module);
  const promises = core('stream/promises') as Module;
  pipelinePromise = promises.pipeline;
  return promises;
}
