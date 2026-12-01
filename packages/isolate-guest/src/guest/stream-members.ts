/**
 * The guest's objects that are streams in Node and none of its core's: Node's core duck-types what it is
 * given, so it asks them for members of Node's names. They get those it cannot do without — accessors, not
 * enumerable, not configurable — computed from fields they already have; no state object, no method of
 * theirs changed. What the core then concludes is not assumed: `isolate-host/tests/stream-lifecycle.test.ts`
 * (each object × each state of its life × each operation, against live Node), and the list of objects is
 * live Node's inventory (`stream-objects.test.ts`). Owner of the exception:
 * `backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md` §Decisions.
 */
import { primordials } from '@riftydev/io';
import fsModule from '@riftydev/runtime-js/builtins/fs';

const { FunctionPrototypeCall, FunctionPrototypeSymbolHasInstance, SafeWeakMap, SafeWeakSet } =
  primordials as unknown as {
    FunctionPrototypeCall(fn: unknown, self: unknown, ...args: unknown[]): unknown;
    FunctionPrototypeSymbolHasInstance(cls: unknown, value: unknown): boolean;
    SafeWeakMap: typeof WeakMap;
    SafeWeakSet: typeof WeakSet;
  };

interface FileWriteState {
  readonly destroyed: boolean;
  readonly finished: boolean;
  readonly finishEmitted: boolean;
  readonly failed: boolean;
  readonly closeEmitted: boolean;
}
type Class = { readonly prototype: object };

/** `member` on `prototype`: `value` of one of `own`'s objects; of any other receiver, Node's own accessor. */
function define<T extends object>(
  prototype: object,
  member: string,
  core: unknown,
  own: (receiver: unknown) => receiver is T,
  value: (stream: T) => boolean | undefined,
): void {
  const node = Object.getOwnPropertyDescriptor((core as Class).prototype, member);
  const cleared = new SafeWeakMap<object, boolean>();
  Object.defineProperty(prototype, member, {
    get(this: unknown) {
      if (!own(this)) return FunctionPrototypeCall(node?.get, this);
      return cleared.get(this) === false ? false : value(this);
    },
    // Node's `closed` and `writableFinished` have no setter.
    ...(node?.set === undefined
      ? {}
      : {
          set(this: unknown, to: unknown) {
            if (own(this)) cleared.set(this, !!to);
            else FunctionPrototypeCall(node.set, this, to);
          },
        }),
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
  define(ownPrototype(out), 'writable', Writable, among(out), () => true);
  // Its pull APIs are the named gap a read of `compose(process.stdin)` ends at.
  const input = [process.stdin];
  define(ownPrototype(input), 'readable', Readable, among(input), () => true);
  // Today's class, until Node's (`runtime-js/fs-write-stream-node-source`, in the isolate 9-i). It has no
  // `_writableState`, so the core takes `writable === false` for «already finished»: false is said only
  // once it is closed, and from `end()`, a failure or `destroy()` until then it is undefined (Node: false).
  const { WriteStream } = fsModule;
  const file = (receiver: unknown): receiver is FileWriteState =>
    FunctionPrototypeSymbolHasInstance(WriteStream, receiver) &&
    typeof (receiver as FileWriteState).closeEmitted === 'boolean';
  const members: Readonly<Record<string, (s: FileWriteState) => boolean | undefined>> = {
    writable: (s) =>
      s.closeEmitted ? false : s.destroyed || s.finished || s.failed ? undefined : true,
    closed: (s) => s.closeEmitted,
    writableFinished: (s) => s.finishEmitted && !s.failed,
  };
  for (const [member, value] of Object.entries(members))
    define(WriteStream.prototype, member, Writable, file, value);
}
