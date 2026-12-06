/**
 * The guest's objects that are streams in Node and none of its core's: Node's core duck-types what it is
 * given, so it asks them for members of Node's names. They get the one it cannot do without — an accessor, not
 * enumerable, not configurable, at Node's depth, over a holder of its state reached through `this` (`kState`); no
 * method of theirs changed. What the core then concludes is not assumed: `isolate-host/tests/stream-lifecycle.test.ts`
 * (each object × each state of its life × each operation, against live Node), and the list of objects is
 * live Node's inventory (`stream-objects.test.ts`). Owner of the exception:
 * `backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md` §Decisions.
 */
import { primordials } from '@riftydev/io';

const { FunctionPrototypeCall } = primordials as unknown as {
  FunctionPrototypeCall(fn: unknown, self: unknown, ...args: unknown[]): unknown;
};

type Class = { readonly prototype: object };
type State = { value: boolean };

/**
 * The member's state, in a holder on the object reached through `this`, as Node reads `this._writableState`:
 * a receiver made of the object (`Object.create`, a Proxy, a clone of its descriptors) reads and sets the object's.
 * Enumerable, as Node's state is: `Object.assign` copies it.
 */
const kState = Symbol('rifty.stdioState');

/** `member` on `prototype`: the holder's value where `this` reaches one; of any other receiver, Node's own accessor. */
function define(prototype: object, member: 'readable' | 'writable', core: unknown): void {
  const node = Object.getOwnPropertyDescriptor((core as Class).prototype, member);
  const stateOf = (receiver: unknown): State | undefined =>
    receiver === null || receiver === undefined
      ? undefined
      : ((receiver as Record<symbol, State | undefined>)[kState] ?? undefined);
  Object.defineProperty(prototype, member, {
    __proto__: null,
    get(this: unknown) {
      const state = stateOf(this);
      return state !== undefined ? state.value : FunctionPrototypeCall(node?.get, this);
    },
    set(this: unknown, to: unknown) {
      const state = stateOf(this);
      if (state !== undefined) state.value = !!to;
      else FunctionPrototypeCall(node?.set, this, to);
    },
  } as PropertyDescriptor);
}

/**
 * Prototypes of these objects' own below the one they share with every other emitter, `depth` of them, as
 * deep as Node's class that owns the member (a pipe: `Socket` → `Duplex`, `writable`; → `Readable`, `readable`):
 * the deepest one, which the member goes on.
 */
function ownChain(streams: readonly object[], depth: number): object {
  let prototype = Object.getPrototypeOf(streams[0]) as object;
  let deepest: object | undefined;
  for (let i = 0; i < depth; i++) {
    prototype = Object.create(prototype);
    deepest ??= prototype;
  }
  for (const stream of streams) {
    Object.setPrototypeOf(stream, prototype);
    (stream as Record<symbol, State>)[kState] = { __proto__: null, value: true } as State;
  }
  return deepest as object;
}

/** Once, before guest code, after the core: its classes given. */
export function defineStreamMembers(
  process: { readonly stdin: object; readonly stdout: object; readonly stderr: object },
  { Readable, Writable }: { readonly Readable: unknown; readonly Writable: unknown },
): void {
  define(ownChain([process.stdout, process.stderr], 2), 'writable', Writable);
  // Its pull APIs are the named gap a read of `compose(process.stdin)` ends at.
  define(ownChain([process.stdin], 3), 'readable', Readable);
}
