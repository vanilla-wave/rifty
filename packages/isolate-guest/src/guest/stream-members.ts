/**
 * The guest's objects that are streams in Node and none of its core's: Node's core duck-types what it is
 * given, so it asks them for members of Node's names. They get the one it cannot do without — an accessor, not
 * enumerable, not configurable, at Node's depth, over a holder of its state reached through `this` (`kState`), Node's
 * own where `this` reaches a core state; no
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

type Member = 'readable' | 'writable';

/**
 * The member's state, in a holder on the object reached through `this`, as Node reads `this._writableState`:
 * a receiver made of the object (`Object.create`, a Proxy, a clone of its descriptors) reads and sets the object's.
 * Enumerable, as Node's state is: `Object.assign` copies it. One per member, as Node's two states.
 */
const kState: Readonly<Record<Member, symbol>> = {
  writable: Symbol('rifty.writableState'),
  readable: Symbol('rifty.readableState'),
};
const CORE_STATE: Readonly<Record<Member, string>> = {
  writable: '_writableState',
  readable: '_readableState',
};

/**
 * `member` on `prototype`, reading the receiver's core state once, as Node's accessor: one there (a core stream
 * of the program's below the object), Node's accessor over it; none, the holder's value where `this` reaches one.
 */
function define(prototype: object, member: Member, core: unknown): void {
  const node = Object.getOwnPropertyDescriptor((core as Class).prototype, member);
  const key = CORE_STATE[member];
  const holder = (receiver: unknown): State | undefined =>
    ((receiver as Record<symbol, State | undefined>)[kState[member]] ?? undefined) as
      | State
      | undefined;
  Object.defineProperty(prototype, member, {
    __proto__: null,
    get(this: Record<string, unknown>) {
      const state = this[key];
      const own = state === undefined ? holder(this) : undefined;
      if (own !== undefined) return own.value;
      return FunctionPrototypeCall(node?.get, { __proto__: null, [key]: state });
    },
    set(this: Record<string, unknown>, to: unknown) {
      const state = this[key];
      if (state === undefined) {
        const own = holder(this);
        if (own !== undefined) own.value = !!to;
      } else if (state) (this[key] as Record<string, unknown>)[member] = !!to; // Node's setter, its second read
    },
  } as PropertyDescriptor);
}

/**
 * Prototypes of these objects' own below the one they share with every other emitter, `depth` of them, as
 * deep as Node's class that owns the member (a pipe: `Socket` → `Duplex`, `writable`; → `Readable`, `readable`):
 * the deepest one, which the member goes on.
 */
function ownChain(streams: readonly object[], depth: number, member: Member): object {
  let prototype = Object.getPrototypeOf(streams[0]) as object;
  let deepest: object | undefined;
  for (let i = 0; i < depth; i++) {
    prototype = Object.create(prototype);
    deepest ??= prototype;
  }
  for (const stream of streams) {
    Object.setPrototypeOf(stream, prototype);
    (stream as Record<symbol, State>)[kState[member]] = { __proto__: null, value: true } as State;
  }
  return deepest as object;
}

/** Once, before guest code, after the core: its classes given. */
export function defineStreamMembers(
  process: { readonly stdin: object; readonly stdout: object; readonly stderr: object },
  { Readable, Writable }: { readonly Readable: unknown; readonly Writable: unknown },
): void {
  define(ownChain([process.stdout, process.stderr], 2, 'writable'), 'writable', Writable);
  // Its pull APIs are the named gap a read of `compose(process.stdin)` ends at.
  define(ownChain([process.stdin], 3, 'readable'), 'readable', Readable);
}
