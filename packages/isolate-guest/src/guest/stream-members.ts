/**
 * The guest's objects that are streams in Node and none of its core's: Node's core duck-types what it is
 * given, so it asks them for members of Node's names. They get the one it cannot do without — an accessor, not
 * enumerable, not configurable; no state object, no method of theirs changed. What the core then concludes is not assumed: `isolate-host/tests/stream-lifecycle.test.ts`
 * (each object × each state of its life × each operation, against live Node), and the list of objects is
 * live Node's inventory (`stream-objects.test.ts`). Owner of the exception:
 * `backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md` §Decisions.
 */
import { primordials } from '@riftydev/io';

const { FunctionPrototypeCall, SafeWeakMap, SafeWeakSet } = primordials as unknown as {
  FunctionPrototypeCall(fn: unknown, self: unknown, ...args: unknown[]): unknown;
  SafeWeakMap: typeof WeakMap;
  SafeWeakSet: typeof WeakSet;
};

type Class = { readonly prototype: object };

/** `member` on `prototype`: true of one of `own`'s objects until cleared; of any other receiver, Node's own accessor. */
function define(
  prototype: object,
  member: 'readable' | 'writable',
  core: unknown,
  own: (receiver: unknown) => receiver is object,
): void {
  const node = Object.getOwnPropertyDescriptor((core as Class).prototype, member);
  const cleared = new SafeWeakMap<object, boolean>();
  Object.defineProperty(prototype, member, {
    get(this: unknown) {
      return own(this) ? (cleared.get(this) ?? true) : FunctionPrototypeCall(node?.get, this);
    },
    set(this: unknown, to: unknown) {
      if (own(this)) cleared.set(this, !!to);
      else FunctionPrototypeCall(node?.set, this, to);
    },
  });
}

/** A prototype of these objects' own, below the one they share with every other emitter. */
function ownPrototype(streams: readonly object[]): object {
  const prototype = Object.create(Object.getPrototypeOf(streams[0]));
  for (const stream of streams) Object.setPrototypeOf(stream, prototype);
  return prototype;
}

const among = (streams: readonly object[]) => {
  const set = new SafeWeakSet(streams);
  return (receiver: unknown): receiver is object => set.has(receiver as object);
};

/** Once, before guest code, after the core: its classes given. */
export function defineStreamMembers(
  process: { readonly stdin: object; readonly stdout: object; readonly stderr: object },
  { Readable, Writable }: { readonly Readable: unknown; readonly Writable: unknown },
): void {
  const out = [process.stdout, process.stderr];
  define(ownPrototype(out), 'writable', Writable, among(out));
  // Its pull APIs are the named gap a read of `compose(process.stdin)` ends at.
  const input = [process.stdin];
  define(ownPrototype(input), 'readable', Readable, among(input));
}
