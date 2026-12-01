/**
 * The guest realm's fs streams: Node v24.16.0's `lib/internal/fs/streams.js`, whole, in the generated
 * core (ADR-0575 §3). The guest build puts this module in place of runtime-js's hand-written
 * `fs-streams.ts` (`scripts/node-stream-core.mjs`); `defineFsStreams` fills it once, with the core.
 * Here: `lib/fs.js`'s own statements for them — one binding a class, read by `create*Stream`, written by
 * a program's `fs.ReadStream = …` (graceful-fs).
 */
import { Buffer } from '@riftydev/runtime-js/builtins/buffer';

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

type Done = (error: NodeJS.ErrnoException | null, count?: number, buffers?: unknown) => void;
interface Fs {
  write(fd: number, data: Uint8Array, at: number, size: number, pos: unknown, cb: Done): void;
  fstat(fd: number, cb: Done): void;
  readonly writev?: unknown;
  readonly fsync?: unknown;
}

/**
 * What the file reads as `require('fs')`: the program's own object, live, and the two members it lacks
 * until `runtime-js/fs-writev-fsync` (then this goes). A batch is one write of the joined bytes, as one
 * `pwritev` is; a memory file has nothing to flush, so `fsync` knows its fd alone. A program's own
 * `fs.writev`/`fs.fsync` come first, and a batch goes through the program's `fs.write`: where a program
 * replaced the members it found, the descriptor is the replacement's.
 */
export function fsForStreams(fs: Fs): object {
  const writev = (
    fd: number,
    buffers: readonly Uint8Array[],
    position: unknown,
    cb: Done,
  ): void => {
    const all = Buffer.concat(buffers);
    fs.write(fd, all, 0, all.length, position, (error, count = 0) => cb(error, count, buffers));
  };
  const fsync = (fd: number, cb: Done): void => {
    fs.fstat(fd, (error) => {
      if (error?.code !== 'EBADF') return cb(error);
      const { code, errno } = error;
      cb(
        Object.assign(new Error('EBADF: bad file descriptor, fsync'), {
          errno,
          code,
          syscall: 'fsync',
        }),
      );
    });
  };
  return {
    __proto__: fs,
    get writev() {
      return fs.writev ?? writev;
    },
    get fsync() {
      return fs.fsync ?? fsync;
    },
  };
}

/** Once, before guest code: `classes` is the core's `internal/fs/streams`, `fs` is `require('fs')`. */
export function defineFsStreams(fs: Fs, classes: Record<string, unknown>): void {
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
