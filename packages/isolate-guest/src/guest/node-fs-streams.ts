/**
 * The guest realm's fs streams: Node v24.16.0's `lib/internal/fs/streams.js`, whole, in the generated
 * core (ADR-0575 §3). The guest build puts this module in place of runtime-js's hand-written
 * `fs-streams.ts` (`scripts/node-stream-core.mjs`); `defineFsStreams` fills it once, with the core.
 * Here: `lib/fs.js`'s own statements for them — one binding a class, read by `create*Stream`, written by
 * a program's `fs.ReadStream = …` (graceful-fs).
 */
import { primordials } from '@riftydev/io';

/** Captured before guest code: a program that replaces `Reflect`'s members reaches none of these. */
const { ReflectApply } = primordials as unknown as { ReflectApply: typeof Reflect.apply };
/** The engine's, before `setUp` wraps the realm's: `util.types.isProxy` answers `false` for this wrapper. */
const NativeProxy = Proxy;

type Class = new (path: unknown, options?: unknown) => object;

export let FileReadStream: Class;
export let FileWriteStream: Class;
let ReadStream: Class;
let WriteStream: Class;

export function createReadStream(path: unknown, options: unknown): object {
  return new ReadStream(path, options);
}
export function createWriteStream(path: unknown, options: unknown): object {
  return new WriteStream(path, options);
}

/**
 * What the file reads as `require('fs')`: the program's own object, live (a member it replaced is the one
 * called, on `fs`).
 */
export function fsForStreams(fs: object): object {
  // Over an object of its own (a frozen `fs`'s members bind what a get of them answers): the program's member as
  // it is at the get, the streams' call of it a call on `fs`, as Node's; one not a function as it is, for Node's check.
  return new NativeProxy({}, {
    __proto__: null as never,
    get(_: object, key: string) {
      const member = (fs as Record<string, unknown>)[key];
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => ReflectApply(member, fs, args);
    },
  } as ProxyHandler<object>);
}

/** Once, before guest code: `classes` is the core's `internal/fs/streams`, `fs` is `require('fs')`. */
export function defineFsStreams(fs: object, classes: Record<string, unknown>): void {
  ReadStream = FileReadStream = classes.ReadStream as Class;
  WriteStream = FileWriteStream = classes.WriteStream as Class;
  const accessors = {
    get ReadStream() {
      return ReadStream;
    },
    set ReadStream(val) {
      ReadStream = val;
    },
    get WriteStream() {
      return WriteStream;
    },
    set WriteStream(val) {
      WriteStream = val;
    },
    get FileReadStream() {
      return FileReadStream;
    },
    set FileReadStream(val) {
      FileReadStream = val;
    },
    get FileWriteStream() {
      return FileWriteStream;
    },
    set FileWriteStream(val) {
      FileWriteStream = val;
    },
  };
  Object.defineProperties(fs, Object.getOwnPropertyDescriptors(accessors));
}
