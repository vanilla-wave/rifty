/**
 * fd 0 here: stdin has no input and never ends (`runtime-js/process-stdin-no-input-never-ends`), so an async read of
 * it would never call back. At the source rifty's `fs` reads it from, after its own checks of the call: a named gap,
 * as `readSync` of it already is — whatever reached it (`fs.read`, a replacement over it, a stream's `options.fs`).
 * Thrown in the call: `fs.read` hands a source's throw to its callback through the deferral gate (`deferPool`), so an
 * ending process never runs it, as Node's never does.
 */
import { notImplemented } from './loud.ts';

/** `runtime-js` `stdio-fd-source.ts`, registered across bundles. */
const PROCESS_FDS = Symbol.for('rifty.runtime-js.process-fds.v1');
type Bytes = (error: Error | null, bytes?: Uint8Array) => void;
interface Source {
  readonly closed: boolean;
  readSync(length: number): Uint8Array;
  read(length: number, callback: Bytes): void;
  close(): void;
}
/** Once, before guest code. */
export function refuseStdinRead(process: object): void {
  const sources = (process as Record<symbol, { readonly stdin?: Source } | undefined>)[PROCESS_FDS];
  const stdin = sources?.stdin;
  if (stdin === undefined) return;
  const refusing: Source = {
    get closed() {
      return stdin.closed;
    },
    readSync: (length) => stdin.readSync(length),
    read(length, callback) {
      // A closed fd's `EBADF` and an empty read are the source's own.
      if (stdin.closed || length === 0) return stdin.read(length, callback);
      throw notImplemented('isolate-host.fs.read-stdin', 'stdin has no input here and never ends');
    },
    close: () => stdin.close(),
  };
  Object.defineProperty(process, PROCESS_FDS, {
    value: { __proto__: sources, stdin: refusing },
    configurable: true,
  });
}
