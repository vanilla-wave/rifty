/**
 * Stream core differential (ADR-0575 §7, unit 8a; what each row found:
 * docs/backlog/runtime-js/reference/stream-core-differential/README.md): Node v24.16.0's generated
 * stream core (io `streams/node/generated/`), not through a host's wiring, run by the same program three ways — live Node, the core on Node's own
 * bindings, the core on rifty's bindings (`streams/node/bindings.ts`) — and compared whole: exit
 * code, every stdout line, stderr (stack frames dropped), the files written.
 *
 * - One comparison (`compare.ts`): outputs whole and in order; Node's own variance only as declared
 *   `RACES` (correlated outcomes), rifty's differences only as `PINNED` (Node's value, rifty's, the
 *   owner); a pinned row that turns equal is red until its pin goes.
 * - The core on Node's bindings equals live Node on every row: the generated text is Node's.
 * - The core on rifty's bindings equals it on every row but the pinned ones.
 * - Programs: the goal's carrier and matrices (isolate-host `fixtures/streams-scenario/`) and this
 *   directory's `programs/`; parity cases: `cases/stream` and the `cases/fs` stream cases. Every
 *   one is run or in `NOT_RUN` with its reason (`coverageProblems`).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONSUMERS } from '../../packages/isolate-host/tests/stream-consumers.ts';
import {
  CARRIER,
  MATRICES,
  entriesOf,
  skipArgs,
  workspace,
} from '../../packages/isolate-host/tests/streams-scenario.ts';
import {
  type Observation,
  type Pin,
  type Race,
  compareColumns,
  sha256,
  stderrWithoutFrames,
} from './node-streams-differential/compare.ts';
import {
  COLUMNS,
  type Outcome,
  RUN_TIMEOUT_MS,
  type Run,
  runColumn,
} from './node-streams-differential/harness.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const FIXTURES = join(repo, 'packages/isolate-host/tests/fixtures/streams-scenario');
const LOCAL = join(here, 'node-streams-differential/programs');
const CASES = join(repo, 'tools/node-parity-runner/cases');

/** Items the differential does not run, with the reason. */
// Unit 8b's consumer programs (PR #496) not comparable here, by what a run of the three columns gave
// (2026-12-01); 8b's hosts compare them (packages/isolate-host/tests/stream-consumers.ts), 8c's.
const NODE_OBJECT =
  'live Node and the core on Node bindings differ: it asks the class chain of an object of Node modules (zlib, http, net, crypto, process streams), which stand on Node’s own stream classes there, not on the program’s';
const OTHER_MODULE =
  'live Node and the core on Node bindings are equal; the rifty column differs by a rifty module that is not over the core and has no host here: ';
const NOT_RUN: Readonly<Record<string, string>> = {
  'g-child-release': `${OTHER_MODULE}child_process's same-realm child (no kernel)`,
  'g-child-stdio': `${OTHER_MODULE}child_process's same-realm child (no kernel)`,
  'g-class-chain': NODE_OBJECT,
  'g-duplex-from-writable': `${OTHER_MODULE}process.stdout/stderr have no writable (the isolate guest gives it; runtime-js/stream-core-node-sources, the other hosts)`,
  'g-gzip': NODE_OBJECT,
  'g-http': NODE_OBJECT,
  'g-http-abort': `${OTHER_MODULE}no http module in this realm (MODULE_NOT_FOUND)`,
  'g-http-upgrade': NODE_OBJECT,
  'g-net-server': NODE_OBJECT,
  'g-process-stdio': NODE_OBJECT,
  'g-worker-stdio': `${OTHER_MODULE}worker_threads' same-realm Worker (no kernel)`,
  'stream/pipe-process-stdio-exit.case.ts':
    'node-cli-eval case: process exit through the CLI, not the core',
};
/**
 * Owners of the rows where rifty's bindings differ from Node's today (each a backlog item; the
 * markers name it, `backlog:check` does not scan `tests/`). Units 1, 2, 3, 4 and 4b landed: their
 * rows are equal. Measured with the hosts' process setup (`installProcessGlobals`), main 7dca73539.
 */
// TODO(backlog: runtime-js/fs-writev-fsync)
const WRITEV = 'runtime-js/fs-writev-fsync';
// TODO(backlog: runtime-js/stream-core-abort-listeners-host-event-target)
const AL = 'runtime-js/stream-core-abort-listeners-host-event-target';
// rifty's `process.nextTick` order against promise jobs (one array drained by a microtask).
// TODO(backlog: runtime-js/next-tick-order-as-node)
const TICK = 'runtime-js/next-tick-order-as-node';
// rifty's fs calls run in submission order, one turn each (`ioTurn`): a guard, no gap.
const IO_TURN = 'runtime-js/src/builtins/fs-io-turn.ts';
// rifty's fs completion turn after a submitting immediate: Node's later order, always.
// TODO(backlog: runtime-js/loop-phase-of-current-turn)
const LOOP_PHASE = 'runtime-js/loop-phase-of-current-turn';
// TODO(backlog: runtime-js/fs-empty-path-opens-cwd)
const EMPTY_PATH = 'runtime-js/fs-empty-path-opens-cwd';
// TODO(backlog: runtime-js/post-guest-paths-use-replaceable-intrinsics)
const LIVE = 'runtime-js/post-guest-paths-use-replaceable-intrinsics';
// m10 reads the listener count through `process.getBuiltinModule('events')`, which rifty's process lacks.
// TODO(backlog: runtime-js/process-get-builtin-module)
const BUILTIN_MODULE = 'runtime-js/process-get-builtin-module';
// TODO(backlog: runtime-js/browser-host-realm-uncaught-fatal-report)
const BROWSER_FATAL = 'runtime-js/browser-host-realm-uncaught-fatal-report';
// `process.argv0` is `'rifty'`: a warning's `(Use \`rifty --trace-deprecation …\`)` hint.
// TODO(backlog: runtime-js/process-versions-node-honesty)
const IDENTITY = 'runtime-js/process-versions-node-honesty';
// TODO(backlog: runtime-js/file-url-host-error-platform)
const FILE_URL = 'runtime-js/file-url-host-error-platform';
// TODO(backlog: runtime-js/inspect-default-format-gaps)
const INSPECT = 'runtime-js/inspect-default-format-gaps';
// TODO(backlog: runtime-js/process-stdio-writable-end-surface)
const STDIO_END = 'runtime-js/process-stdio-writable-end-surface';
interface Pinned {
  readonly owner: string;
  readonly node: string;
  readonly rifty: readonly string[];
}
/** Owner, Node's value (the core on Node's bindings), today's rifty value(s). */
const pin = (owner: string, node: string, ...rifty: string[]): Pinned => ({ owner, node, rifty });
/** item → `exit` | `stderr` | `stdout` (whole) | `files` (listing) | a row name (its line `<row> => <value>`) → pin. */
const PINNED: Readonly<Record<string, Readonly<Record<string, Pinned>>>> = {
  'b1-bindings': {
    'fs.writev / fs.fsync / fs.writevSync / fs.fsyncSync types': pin(
      WRITEV,
      'writev:function fsync:function writevSync:function fsyncSync:function fdatasync:function',
      'writev:undefined fsync:undefined writevSync:undefined fsyncSync:undefined fdatasync:undefined',
    ),
  },
  'm5-writestream': {
    // Node's WriteStream sets `_writev = null` without `fs.writev` (streams.js:373).
    'member types': pin(
      WRITEV,
      'write:function end:function cork:function uncork:function setDefaultEncoding:function destroy:function close:function destroySoon:function _write:function _writev:function _final:undefined _destroy:function _construct:function open:function',
      'write:function end:function cork:function uncork:function setDefaultEncoding:function destroy:function close:function destroySoon:function _write:function _writev:object _final:undefined _destroy:function _construct:function open:function',
    ),
  },
  // Fresh `kResistStopPropagation`/`kWeakHandler` (a host EventTarget ignores them), variant A.
  'm9-abort-stop-propagation': {
    'promises.pipeline(r, w, {signal}), abort after a stopping listener': pin(
      AL,
      'ABORT_ERR,destroyed=true/true',
      'pending,destroyed=false/false',
    ),
    'finished(r, {signal}) after a stopping listener': pin(AL, 'ABORT_ERR', 'pending'),
    'addAbortSignal(signal, r) after a stopping listener': pin(
      AL,
      'error ABORT_ERR,destroyed=true',
      'destroyed=false',
    ),
  },
  // `fs.open` cuts its callback off the arguments with a live `slice` (`builtins/fs.ts`).
  'p1-intrinsics-replaced: Array.prototype.slice throws': {
    stdout: pin(
      LIVE,
      'Array.prototype.slice throws => A.B.C. 12 hello intrinsics finished:ok\n',
      'Array.prototype.slice throws => threw replaced slice called\n',
    ),
  },
  // fs.open chains through the live Promise.resolve().then.
  'p1-intrinsics-replaced: Promise.prototype.then throws': {
    'Promise.prototype.then throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced then called',
    ),
  },
  'm10-abort-order-leak': {
    'listeners left on the signal after 10000 completed reduce({signal})': pin(
      BUILTIN_MODULE,
      'listeners=10000',
      'listeners=n/a',
    ),
    'listeners left on the signal after 40000 completed finished(r, {signal})': pin(
      BUILTIN_MODULE,
      'listeners=0',
      'listeners=n/a',
    ),
  },
  // The `Emitted 'error'` line is Node's; what is left is the fatal report's form (no blank line and
  // no `Node.js v…` line).
  'e1-unhandled-error': {
    stderr: pin(
      BROWSER_FATAL,
      "\nError: boom\nEmitted 'error' event on Readable instance at:\n\nNode.js v24.16.0\n",
      "Error: boom\nEmitted 'error' event on Readable instance at:\n",
    ),
  },
  // As e1; the missing `[ERR_UNHANDLED_ERROR]` and own properties: in-process Node's realm hook keys on
  // Node's own `kIsNodeError` (ADR-0581, in-process only).
  'e2-unhandled-non-error': {
    stderr: pin(
      BROWSER_FATAL,
      "\nError [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')\n  code: 'ERR_UNHANDLED_ERROR',\n  context: 'str'\n}\n\nNode.js v24.16.0\n",
      "Error: Unhandled error. ('str')\n",
    ),
  },
  // The `(Use `rifty --trace-warnings …`)` hint; the warnings' text and classes are Node's.
  'e3-max-listeners': {
    stderr: pin(
      IDENTITY,
      '(node:<pid>) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 end listeners added to [PassThrough]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit\n(Use `node --trace-warnings ...` to show where the warning was created)\n(node:<pid>) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 data listeners added to [PassThrough]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit\n',
      '(node:<pid>) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 end listeners added to [PassThrough]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit\n(Use `rifty --trace-warnings ...` to show where the warning was created)\n(node:<pid>) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 data listeners added to [PassThrough]. MaxListeners is 10. Use emitter.setMaxListeners() to increase limit\n',
    ),
  },
  'f1-file-url': {
    host: pin(
      FILE_URL,
      'TypeError|ERR_INVALID_FILE_URL_HOST|File URL host must be "localhost" or empty on linux',
      'TypeError|ERR_INVALID_FILE_URL_HOST|File URL host must be "localhost" or empty on a POSIX platform',
    ),
  },
  'p1-intrinsics-replaced: Array.prototype.shift throws': {
    stderr: pin(
      BROWSER_FATAL,
      '\nError: replaced shift called\n\nNode.js v24.16.0\n',
      'Error: replaced shift called\n',
    ),
  },
  'p1-intrinsics-replaced: Array.prototype.splice throws': {
    stderr: pin(
      BROWSER_FATAL,
      '\nError: replaced splice called\n\nNode.js v24.16.0\n',
      'Error: replaced splice called\n',
    ),
  },
  'p1-intrinsics-replaced: String.prototype.slice throws': {
    'String.prototype.slice throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced slice called',
    ),
  },
  'p1-intrinsics-replaced: String.prototype.includes throws': {
    'String.prototype.includes throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced includes called',
    ),
  },
  'p1-intrinsics-replaced: String.prototype.startsWith throws': {
    'String.prototype.startsWith throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced startsWith called',
    ),
  },
  'p1-intrinsics-replaced: String.prototype.endsWith throws': {
    'String.prototype.endsWith throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced endsWith called',
    ),
  },
  'p1-intrinsics-replaced: String.prototype.split throws': {
    'String.prototype.split throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced split called',
    ),
  },
  // `timers.ts` `runImmediateTurn` reads the live `Map.prototype.get`: an uncaught throw in an immediate.
  'p1-intrinsics-replaced: Map.prototype.get throws': {
    exit: pin(LIVE, '0', '1'),
    stderr: pin(LIVE, '', 'Error: replaced get called\n'),
    stdout: pin(LIVE, 'Map.prototype.get throws => A.B.C. 12 hello intrinsics finished:ok\n', ''),
  },
  // The same turn's live `Map.prototype.delete`.
  'p1-intrinsics-replaced: Map.prototype.delete throws': {
    exit: pin(LIVE, '0', '1'),
    stderr: pin(LIVE, '', 'Error: replaced delete called\n'),
    stdout: pin(
      LIVE,
      'Map.prototype.delete throws => A.B.C. 12 hello intrinsics finished:ok\n',
      '',
    ),
  },
  'p1-intrinsics-replaced: Map.prototype.set throws': {
    'Map.prototype.set throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced set called',
    ),
  },
  'p1-intrinsics-replaced: Number.isInteger throws': {
    'Number.isInteger throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced isInteger called',
    ),
  },
  // rifty's util.inspect prints a function without its own properties.
  'p3-function-names': {
    Readable: pin(
      INSPECT,
      '"Readable"/1 [Function: Readable] { ReadableState: [Function: ReadableState], _fromList: [Function: fromList], from: [Function (anonymous)], fromWeb: [Function (anonymous)], toWeb: [Function (anonymous)], wrap: [Function (anonymous)] }',
      '"Readable"/1 [Function: Readable]',
    ),
    pipeline: pin(
      INSPECT,
      '"pipeline"/0 [Function: pipeline] { Symbol(nodejs.util.promisify.custom): [Getter] }',
      '"pipeline"/0 [Function: pipeline]',
    ),
  },
  'p4-binding-paths': {
    stderr: pin(
      IDENTITY,
      '(node:<pid>) [DEP0135] DeprecationWarning: ReadStream.prototype.open() is deprecated\n(Use `node --trace-deprecation ...` to show where the warning was created)\n',
      '(node:<pid>) [DEP0135] DeprecationWarning: ReadStream.prototype.open() is deprecated\n(Use `rifty --trace-deprecation ...` to show where the warning was created)\n',
    ),
  },
  't1-tick-order: Readable.map().toArray() beside 12 promise jobs': {
    'Readable.map().toArray() beside 12 promise jobs': pin(
      TICK,
      'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,m2,done1,2',
      'c0,c1,m1,c2,c3,c4,c5,c6,c7,c8,c9,c10,m2,c11,done1,2',
    ),
  },
  't1-tick-order: stream/promises.pipeline beside 12 promise jobs': {
    'stream/promises.pipeline beside 12 promise jobs': pin(
      TICK,
      'got x,c0,c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,done',
      'c0,got x,c1,c2,c3,done,c4,c5,c6,c7,c8,c9,c10,c11',
    ),
  },
  't1-tick-order: ticks and promise jobs queued in a for await body': {
    'ticks and promise jobs queued in a for await body': pin(
      TICK,
      'ita,pAa,itb,pAb,tickAa,tickAb,loop end',
      'ita,tickAa,pAa,itb,tickAb,pAb,loop end',
    ),
  },
  't1-tick-order: a tick queued from a microtask, beside a promise job and a stream end': {
    'a tick queued from a microtask, beside a promise job and a stream end': pin(
      TICK,
      'm,p,tick,end',
      'm,tick,end,p',
    ),
  },
  // What is left of rifty's callers of the live intrinsic (Node's own text is `core=`, `events` included).
  'p1-intrinsics-replaced: Array.prototype.push marked': {
    'Array.prototype.push marked': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok core=[core:Readable.pipe core:_addListener core:addChunk core:pipelineImpl core:pump] rifty=[]',
      'A.B.C. 12 hello intrinsics finished:ok core=[core:Readable.pipe core:_addListener core:addChunk core:pipelineImpl core:pump] rifty=[rifty:process.ts:process.nextTick]',
    ),
  },
  // What is left of rifty's callers of the live intrinsic (Node's own text is `core=`, `events` included).
  'p1-intrinsics-replaced: Array.prototype[Symbol.iterator] marked': {
    'Array.prototype[Symbol.iterator] marked': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok core=[core:PassThrough.<anonymous> core:ReadStream.<anonymous> core:Readable.<anonymous> core:Transform.<anonymous> core:Writable.<anonymous> core:from] rifty=[]',
      'A.B.C. 12 hello intrinsics finished:ok core=[core:PassThrough.<anonymous> core:ReadStream.<anonymous> core:Readable.<anonymous> core:Transform.<anonymous> core:Writable.<anonymous> core:from] rifty=[rifty:fs.ts:Object.open rifty:fs.ts:Object.read rifty:memory-backend.ts:MemoryBackend.resolveStrict rifty:path.ts:normalizePath rifty:process-lifecycle-events.ts:runNodeCallback]',
    ),
  },
  // What is left of rifty's callers of the live intrinsic (Node's own text is `core=`, `events` included).
  'p1-intrinsics-replaced: Function.prototype.call marked': {
    'Function.prototype.call marked': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok core=[core:Object.onceWrapper core:PassThrough.Duplex core:PassThrough.EventEmitter core:PassThrough.Stream core:PassThrough.Transform core:PassThrough.onclose core:ReadStream.EventEmitter core:ReadStream.Readable core:ReadStream.Stream core:ReadStream.onclose core:Readable.EventEmitter core:Readable.Stream core:Readable.map core:Readable.on core:Readable.onclose core:Readable.removeListener core:Transform.Duplex core:Transform.EventEmitter core:Transform.Stream core:Transform.onclose core:Transform.onend core:Transform.onfinish core:Writable.EventEmitter core:Writable.Stream core:Writable.destroy core:Writable.onclose core:new PassThrough core:new Readable core:new Transform core:new Writable core:readable._destroy] rifty=[]',
      'A.B.C. 12 hello intrinsics finished:ok core=[core:Object.onceWrapper core:PassThrough.Duplex core:PassThrough.EventEmitter core:PassThrough.Stream core:PassThrough.Transform core:PassThrough.onclose core:ReadStream.EventEmitter core:ReadStream.Readable core:ReadStream.Stream core:ReadStream.onclose core:Readable.EventEmitter core:Readable.Stream core:Readable.map core:Readable.on core:Readable.onclose core:Readable.removeListener core:Transform.Duplex core:Transform.EventEmitter core:Transform.Stream core:Transform.onclose core:Transform.onend core:Transform.onfinish core:Writable.EventEmitter core:Writable.Stream core:Writable.destroy core:Writable.onclose core:new PassThrough core:new Readable core:new Transform core:new Writable core:readable._destroy] rifty=[rifty:process.ts:Promise.Promise.then]',
    ),
  },
  // rifty's `process.nextTick` schedules its drain with a live `queueMicrotask` (`process.ts`).
  'p1-intrinsics-replaced: globalThis.queueMicrotask throws': {
    'globalThis.queueMicrotask throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced queueMicrotask called',
    ),
  },
  // io's `Buffer.from(string)` encodes live (`buffer-codec.ts`).
  'p1-intrinsics-replaced: TextEncoder.prototype.encode throws': {
    'TextEncoder.prototype.encode throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced encode called',
    ),
  },
  // io's `Buffer.from` copies with a live `set` (`buffer.ts`).
  'p1-intrinsics-replaced: %TypedArray%.prototype.set throws': {
    '%TypedArray%.prototype.set throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced set called',
    ),
  },
  // A SILENTLY LOST RUN: rifty's `process.nextTick` drains through the live `queueMicrotask`, so no
  // tick runs and the program ends with exit 0 and no output.
  'p1-intrinsics-replaced: globalThis.queueMicrotask is a no-op': {
    stdout: pin(
      LIVE,
      'globalThis.queueMicrotask is a no-op => A.B.C. 12 hello intrinsics finished:ok\n',
      '',
    ),
  },
  // the vfs range read (`vfs/src/fs-sync.ts`) reads `Math.min` live.
  'p1-intrinsics-replaced: Math.min throws': {
    'Math.min throws': pin(
      LIVE,
      'A.B.C. 12 hello intrinsics finished:ok',
      'threw replaced min called',
    ),
  },
  // rifty's process.stderr has no `end` (pipeline calls it).
  'g-process-stderr-pipeline': {
    stdout: pin(
      STDIO_END,
      'pipeline(src, process.stderr): cb => args=2 undefined undefined\npipeline(src, process.stderr): stderr => writableEnded=false\npipeline(src, process.stderr): uncaught => (none)\ntail => done\n',
      'pipeline(src, process.stderr): cb => (none)\npipeline(src, process.stderr): stderr => (none)\npipeline(src, process.stderr): uncaught => TypeError:dst.end is not a function\nuncaught: TypeError:dst.end is not a function => seen\ntail => done\n',
    ),
  },
  // rifty's fs resolves an empty path to the cwd (a directory) and opens it; Node: ENOENT.
  'p5-process-members: fs.createReadStream(empty Uint8Array path)': {
    'fs.createReadStream(empty Uint8Array path)': pin(
      EMPTY_PATH,
      "error Error[ENOENT]: ENOENT: no such file or directory, open ''",
      'open',
    ),
  },
};
/** Exit codes other than 0 the live-Node run of an item must have (its oracle); any other is red. */
const EXIT: Readonly<Record<string, number>> = {
  'e1-unhandled-error': 1,
  'e2-unhandled-non-error': 1,
  'p1-intrinsics-replaced: Array.prototype.shift throws': 1,
  'p1-intrinsics-replaced: Array.prototype.splice throws': 1,
};
const SHA_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
/**
 * Node's own variance (timer vs libuv pool, two pool requests, two timers under load): a race is a
 * set of correlated outcomes (stdout lines + file digests), each seen from live Node; every column
 * must hold exactly one outcome whole (compare.ts).
 */
const RACES: Readonly<Record<string, readonly Race[]>> = {
  'b1-bindings': [
    {
      id: 'write-close',
      why: 'write and close are two pool requests: either completes first, rarely the close before the write ran (live Node v24.16.0, 2026-11-29, 300 runs 20 at a time: close first 168, write first 131, EBADF 1; 100 one at a time: 52/48/0; 2026-12-07, 600 processes 20 at a time: write first 515, close first 82, close first then write EBADF 3 — the 2026-11-29 300 saw one EBADF order only; PR #632 run 47834850487, job 146685372049). Read after a 20 ms timer, all on one core beside a spinning process Node read w.txt before both callbacks (`"",write cb ok,close cb ok` 2 of 600, the core on Node bindings 3 of 600, 2026-12-07): the row now reads after both callbacks. Since then, 600 processes 20 at a time each, write first/close first/write EBADF first/close first then write EBADF — live Node: plain 466/133/0/1, a 10 ms busy loop after the calls 469/127/3/1, before them 446/153/1/0, on one shared core 600/0/0/0; the core on Node bindings: 512/85/0/3, 465/134/1/0, 475/123/1/1, 599/1/0/0. rifty: write then close (`ioTurn`), 20 of 20: pinned',
      outcomes: [
        [
          'write cb ok,close cb ok,"data"',
          '3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7',
        ],
        [
          'close cb ok,write cb ok,"data"',
          '3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7',
        ],
        ['write cb EBADF:EBADF: bad file descriptor, write,close cb ok,""', SHA_EMPTY],
        ['close cb ok,write cb EBADF:EBADF: bad file descriptor, write,""', SHA_EMPTY],
      ].map(([v, h]) => ({
        lines: [`fs.write then fs.close in the same tick: bytes land => ${v}`],
        files: { 'w.txt': h as string },
      })),
      rifty: { outcome: 0, owner: IO_TURN },
    },
    {
      id: 'read-vs-timer',
      why: 'the pool read completes before or after the check phase (live Node: `timer,read cb,immediate` 298 of 300, `timer,immediate,read cb` 2 of 300, review round 3; 2026-12-07, ended on its callbacks, 600 processes 20 at a time each, read cb first/immediate first — live Node: plain 597/3, a 10 ms busy loop after the calls 600/0, before them 572/28, on one shared core 2/598; the core on Node bindings: 477/123, 600/0, 576/24, 4/596); rifty gives the second 20 of 20: pinned',
      outcomes: ['timer,read cb,immediate', 'timer,immediate,read cb'].map((v) => ({
        lines: [`fs.read callback vs a timer due now => ${v}`],
      })),
      rifty: { outcome: 1, owner: LOOP_PHASE },
    },
  ],
  'm1-hooks-matrix': [
    {
      id: 'destroy-timers',
      why: 'a 1 ms and a 3 ms timer fire in one loop turn or two (CI run 2026-11-26: live Node one order, the core on Node bindings the other). Node v24.16.0, 2026-12-07, 600 processes 20 at a time each, t1 first/Dcb first — live Node: plain 600/0, a 10 ms busy loop after the timers 598/2, before the destroy 597/3, all on one core beside a spinning process 589/11; the core on Node bindings: 543/57, 592/8, 600/0, 565/35',
      outcomes: [
        'D,sync errored=e,t1,Dcb,error e,close',
        'D,sync errored=e,Dcb,error e,close,t1',
      ].map((v) => ({ lines: [`Writable async _destroy callback => ${v}`] })),
    },
  ],
  'w1-fs-windows': [
    {
      id: 'win-4',
      why: 'ws.destroy(err) on the first data of a pipe: whether the chunk lands before the close is the open/write race in the libuv pool (live Node v24.16.0: 0 B in 1 of 300 sequential and 6 of 300 at 20 parallel, review round 2; 12 of 300 sequential on a machine at load >100, 2026-11-29; else the first 1024 B)',
      outcomes: [
        { files: { 'win-4.out': SHA_EMPTY } },
        // the first 1024 B of win.txt
        {
          files: {
            'win-4.out': 'df6f952f2f8794b613eec11e48a3930ca44118919f7b525051a1b4f7b0d63196',
          },
        },
      ],
    },
  ],
};

/** Rows a fixture program skips (`--skip=`), each printed by the local program `by` instead, with why. */
const MOVED_ROWS: Readonly<
  Record<string, readonly { readonly row: string; readonly by: string; readonly why: string }[]>
> = {
  'm5-writestream': [
    {
      row: 'timers run while a WriteStream writes 16 MiB in 64 KiB chunks',
      by: 'm5b-write-16mib.cjs',
      why: "the fixture's 3 s verdict measures the machine here (review round 6, S1)",
    },
  ],
};

interface Item {
  readonly id: string;
  readonly run: () => Promise<Run>;
}
const fixtureProgram = (id: string): Item => {
  const p = [...CARRIER, ...MATRICES, ...CONSUMERS].find((q) => q.id === id);
  if (p === undefined) throw new Error(`${id}: not a carrier program`);
  return {
    id,
    run: async () => ({
      entry: `${id}.cjs`,
      entryFiles: workspace(p),
      cwdFiles: new Map(),
      cwd: '',
      entryInCwd: true,
      args: skipArgs(MOVED_ROWS[id]),
    }),
  };
};
const localProgram = (file: string, row?: string): Item => ({
  id: `${file.replace(/\.cjs$/, '')}${row === undefined ? '' : `: ${row}`}`,
  run: async () => ({
    entry: file,
    entryFiles: new Map([[file, readFileSync(join(LOCAL, file))]]),
    cwdFiles: new Map(),
    cwd: '',
    entryInCwd: true,
    args: row === undefined ? [] : [`--only=${row}`],
  }),
});
/** Local programs run one row per process (`--list`, `--only=`): a row that ends the process hides no other. */
const PER_ROW = new Set([
  'p1-intrinsics-replaced.cjs',
  'p5-process-members.cjs',
  't1-tick-order.cjs',
]);
const rowsOfProgram = (file: string): string[] =>
  spawnSync(process.execPath, [join(LOCAL, file), '--list'], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean);
interface ParityCase {
  readonly code: string;
  readonly kind?: string;
  readonly cwd?: string;
  readonly stdin?: readonly Uint8Array[];
  readonly nodeCliEval?: unknown;
  readonly expectedPhysicalWorkers?: unknown;
  readonly setup?: { readonly files?: Readonly<Record<string, string>> };
}
const caseFiles = (): string[] => [
  ...readdirSync(join(CASES, 'stream'))
    .filter((n) => n.endsWith('.case.ts'))
    .map((n) => `stream/${n}`),
  ...readdirSync(join(CASES, 'fs'))
    .filter((n) => n.endsWith('.case.ts') && n.includes('stream'))
    .map((n) => `fs/${n}`),
];
const parityCase = (path: string): Item => ({
  id: path,
  run: async () => {
    const c = (await import(pathToFileURL(join(CASES, path)).href)).default as ParityCase;
    // An empty `stdin` is no input: every column's stdin is at EOF (harness.ts: `'ignore'`); each
    // column is its own process, so `patchesSharedRealm` patches only that one.
    if (
      (c.kind ?? 'cjs') !== 'cjs' ||
      (c.stdin?.length ?? 0) > 0 ||
      c.nodeCliEval ||
      c.expectedPhysicalWorkers
    )
      throw new Error(`${path}: not a plain CommonJS case; list it in NOT_RUN`);
    const setup = new Map(
      Object.entries(c.setup?.files ?? {}).map(([rel, text]) => [rel, Buffer.from(text)]),
    );
    return {
      entry: 'main.js',
      entryFiles: new Map([...setup, ['main.js', Buffer.from(c.code)]]),
      cwdFiles: setup,
      cwd: (c.cwd ?? '/').replace(/^\/+|\/+$/g, ''),
      entryInCwd: false,
    };
  },
});

const fixtures = readdirSync(FIXTURES)
  .filter((n) => n.endsWith('.cjs'))
  .map((n) => n.replace(/\.cjs$/, ''));
const locals = readdirSync(LOCAL).filter((n) => n.endsWith('.cjs'));
const ITEMS: readonly Item[] = [
  ...fixtures.filter((id) => !(id in NOT_RUN)).map(fixtureProgram),
  ...locals.flatMap((f) =>
    PER_ROW.has(f)
      ? rowsOfProgram(f)
          .filter((r) => !(`${f.replace(/\.cjs$/, '')}: ${r}` in NOT_RUN))
          .map((r) => localProgram(f, r))
      : [localProgram(f)],
  ),
  ...caseFiles()
    .filter((p) => !(p in NOT_RUN))
    .map(parityCase),
];

/** Every program and case is run or listed with a reason; every listing names a real one. */
function coverageProblems(): string[] {
  const all = new Set([
    ...fixtures,
    ...locals.flatMap((f) =>
      PER_ROW.has(f)
        ? rowsOfProgram(f).map((r) => `${f.replace(/\.cjs$/, '')}: ${r}`)
        : [f.replace(/\.cjs$/, '')],
    ),
    ...caseFiles(),
  ]);
  return [
    ...Object.keys(NOT_RUN)
      .filter((k) => !all.has(k))
      .map((k) => `NOT_RUN names no program or case: ${k}`),
    ...[
      ...Object.keys(PINNED),
      ...Object.keys(RACES),
      ...Object.keys(EXIT),
      ...Object.keys(MOVED_ROWS),
    ]
      .filter((k) => !ITEMS.some((i) => i.id === k))
      .map((k) => `PINNED/RACES/EXIT/MOVED_ROWS names an item not run: ${k}`),
    // A skipped row is printed by its local program: both texts name it.
    ...Object.entries(MOVED_ROWS).flatMap(([id, moved]) =>
      moved
        .filter(
          ({ row, by }) =>
            !readFileSync(join(FIXTURES, `${id}.cjs`), 'utf8').includes(`row('${row}'`) ||
            !locals.includes(by) ||
            !readFileSync(join(LOCAL, by), 'utf8').includes(`${row} => `),
        )
        .map(({ row, by }) => `MOVED_ROWS: ${id}'s «${row}» is no row of it, or ${by} prints none`),
    ),
    ...[...all]
      .filter((k) => !(k in NOT_RUN) && !ITEMS.some((i) => i.id === k))
      .map((k) => `neither run nor listed: ${k}`),
  ];
}

/** A column's outcome as the comparator's observation: stderr without frames, files by entry. */
async function observe(o: Outcome): Promise<Observation> {
  const files = await Promise.all(
    [...o.written].map(async ([path, bytes]) =>
      (await entriesOf(path, bytes)).map(([p, entry]) => ({
        path: p,
        entry,
        sha256: sha256(bytes),
      })),
    ),
  );
  return {
    exit: String(o.exitCode),
    stderr: stderrWithoutFrames(o.stderr),
    stdout: o.stdout.split('\n'),
    files: files.flat().sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)),
  };
}
const FIELDS = new Set(['exit', 'stderr', 'stdout', 'files']);
/** An item's pins in the comparator's form. */
const pinsOf = (id: string): Pin[] =>
  Object.entries(PINNED[id] ?? {}).map(([k, p]) =>
    FIELDS.has(k)
      ? { owner: p.owner, at: k as Pin['at'], node: p.node, rifty: p.rifty }
      : {
          owner: p.owner,
          at: 'line',
          node: `${k} => ${p.node}`,
          rifty: p.rifty.map((v) => `${k} => ${v}`),
        },
  );

describe('stream core 8a differential: Node v24.16.0 core on Node bindings = on rifty bindings', () => {
  it('runs every program and parity case or lists why not', () => {
    expect(coverageProblems()).toEqual([]);
  });

  it.each([
    ["every binding behaves as Node's own on the same inputs (bindings-vs-node.mts)", []],
    ['the same out of a bundle that renames their top-level names (--collide)', ['--collide']],
  ])(
    '%s',
    (_, args) => {
      const r = spawnSync(
        process.execPath,
        [
          '--expose-internals',
          '--import',
          join(repo, 'node_modules/tsx/dist/loader.mjs'),
          join(here, 'node-streams-differential/bindings-vs-node.mts'),
          ...args,
        ],
        { encoding: 'utf8' },
      );
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout)).toEqual([]);
    },
    60_000,
  );

  // `it.concurrent` runs fifteen processes at once (five items): only where the cores carry them. On a
  // four-core CI runner they nearly doubled the time of `installer.contract.test.ts` beside them, past its
  // 5 s test timeout (PR #471 review round 5, B1): there one item, three processes.
  const each = availableParallelism() >= 16 ? it.concurrent : it;
  for (const item of ITEMS)
    each(
      item.id,
      async () => {
        const run = await item.run();
        const [node, nodeCore, rifty] = (await Promise.all(
          COLUMNS.map(async (c) => observe(await runColumn(c, run))),
        )) as [Observation, Observation, Observation];
        const verdict = compareColumns(
          { node, nodeCore, rifty },
          { exit: String(EXIT[item.id] ?? 0), races: RACES[item.id] ?? [], pins: pinsOf(item.id) },
        );
        expect(verdict, `VERDICT ${JSON.stringify(verdict)}`).toEqual({
          oracle: [],
          differs: [],
          unpinnedEqual: [],
        });
      },
      3 * RUN_TIMEOUT_MS,
    );
});
