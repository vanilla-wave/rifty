/**
 * The guest realm's one stream core: Node v24.16.0's, generated (`@riftydev/io/streams/node`,
 * ADR-0575). The guest build puts this module in place of io's hand-written `streams/index.ts`
 * (`scripts/node-stream-core.mjs`): the same names, live bindings assigned by `createStreamCore` —
 * once, at the end of `setUp()`, over the globals the host has installed and before guest code. No
 * module of the bundle reads them while it loads.
 */
import { primordials as intrinsics, loadBuiltin } from '@riftydev/io';
import { coreBindings, createNodeStreamCore } from '@riftydev/io/streams/node';

type Module = Record<string, unknown>;

const { ReflectConstruct } = intrinsics as unknown as {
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
const live = (name: string): unknown =>
  class {
    constructor(...args: unknown[]) {
      // biome-ignore lint/correctness/noConstructorReturn: the instance is the global's own.
      return ReflectConstruct(
        (globalThis as unknown as Record<string, never>)[name] as never,
        args,
      );
    }
  };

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
  const bindHere = (id: string): unknown => {
    if (id === 'internal/event_target') return eventTarget;
    const bound = bind(id) as Module;
    const classes = WEB[id];
    if (classes === undefined) return bound;
    const here: Module = { ...bound };
    for (let i = 0; i < classes.length; i++)
      here[classes[i] as string] = live(classes[i] as string);
    return here;
  };
  const load = createNodeStreamCore(
    primordials,
    internalBinding,
    bindHere,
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

/**
 * `process.stdout`/`stderr` are no Node streams here (`runtime-js/process-stdio-writable-end-surface`),
 * but Node's core asks a stream it is given for `writable`; without it `Duplex.from({ writable:
 * process.stdout })`, which rifty's streams took, has no writable side, and a read of
 * `compose(process.stdout)` never settles. Node's is an accessor of the class: so is this, on a prototype
 * of the object's own (a `delete` finds nothing, a set coerces).
 */
export function defineWritable(stream: object): void {
  let writable = true;
  Object.setPrototypeOf(
    stream,
    Object.create(Object.getPrototypeOf(stream), {
      writable: {
        get: () => writable,
        set: (value: unknown) => {
          writable = !!value;
        },
      },
    }),
  );
}
