/**
 * The guest's objects that are streams in Node and none of its core's: Node's core, which duck-types what
 * it is given, asks them for `writable` / `readable`. Without them `Duplex.from({ writable:
 * process.stdout })`, which rifty's streams took, has no writable side, and a read of
 * `compose(process.stdout)` never settles. So they get Node's member — an accessor, not enumerable, not
 * configurable — and nothing else of them changes (`backlog/runtime-js/reference/
 * stream-core-consumer-guard-rows/README.md` §Decisions; the list is live Node's inventory's,
 * `isolate-host/tests/stream-objects.test.ts`).
 */
import { primordials } from '@riftydev/io';
import fsModule from '@riftydev/runtime-js/builtins/fs';

const { SafeWeakMap } = primordials as unknown as { SafeWeakMap: typeof WeakMap };

interface FileWriteState {
  readonly destroyed: boolean;
  readonly finished: boolean;
  readonly failed: boolean;
}

/** `live`: what the object itself says of it (Node's: not destroyed, errored or ended). */
function define(
  prototype: object,
  member: 'readable' | 'writable',
  live: (stream: object) => boolean = () => true,
): void {
  const set = new SafeWeakMap<object, boolean>();
  Object.defineProperty(prototype, member, {
    get(this: object) {
      return (set.get(this) ?? true) && live(this);
    },
    set(this: object, value: unknown) {
      set.set(this, !!value);
    },
  });
}

/** A prototype of these objects' own, below the one they share with every other emitter. */
function ownPrototype(streams: readonly object[]): object {
  const prototype = Object.create(Object.getPrototypeOf(streams[0]));
  for (const stream of streams) Object.setPrototypeOf(stream, prototype);
  return prototype;
}

/** Once, before guest code. */
export function defineStreamMembers(process: {
  readonly stdin: object;
  readonly stdout: object;
  readonly stderr: object;
}): void {
  define(ownPrototype([process.stdout, process.stderr]), 'writable');
  // Its pull APIs are the named gap a read of `compose(process.stdin)` ends at.
  define(ownPrototype([process.stdin]), 'readable');
  // Today's class, until 9w (`runtime-js/fs-write-stream-node-source`).
  define(fsModule.WriteStream.prototype, 'writable', (stream) => {
    const { destroyed, finished, failed } = stream as FileWriteState;
    return !destroyed && !finished && !failed;
  });
}
