/**
 * Every place rifty defers what Node runs from a tick, the thread pool or another task of its
 * loop — the one source of `check:deferrals` (each file's gate calls must be claimed here) and of
 * the exit differential's `site:*` cells (each site's argument classes, run in an `'exit'`
 * listener against live Node). ADR-0557; PR #486 review round 6.
 *
 * The rule: Node refuses nothing, it never runs the deferred step. What Node does inside the call
 * (argument checks, option getters, a synchronous answer) stays inside the call; only the
 * continuation meets the gate, and its kind is chosen per path, as Node's source chooses it.
 *
 * `gates`: calls of the helper in `file` this site accounts for. `cells`: class → code; `cb` logs
 * and sets `exitCode`, `attempt(f)` logs a throw's code and sets 4, `settled(p)` logs a promise.
 * `unreachable`: why the isolate host cannot run it. A site needs one or the other.
 */
const ST = "const stream = require('stream');";
const C = "require('crypto')";
const DNS = "require('dns')";
const RL = "require('readline')";
const FS = "require('fs')";
const OTHER_HOSTS = 'the module is a declared gap on the isolate host; browser hosts only';

export const SITES = [
  {
    file: 'packages/runtime-js/src/builtins/crypto.ts',
    site: 'randomBytes / randomFill callbacks',
    node: 'RandomBytesJob on the pool; size 0 calls back inside the call',
    gates: 3,
    cells: {
      bytes: `${C}.randomBytes(4, cb)`,
      bytesZero: `${C}.randomBytes(0, cb)`,
      bytesBadCallback: `attempt(() => ${C}.randomBytes(4, 5))`,
      bytesBadSize: `attempt(() => ${C}.randomBytes(-1, cb))`,
      bytesPromisified: `settled(require('util').promisify(${C}.randomBytes)(4))`,
      fill: `${C}.randomFill(Buffer.alloc(4), cb)`,
      fillEmpty: `${C}.randomFill(Buffer.alloc(0), cb)`,
      fillSizeZero: `${C}.randomFill(Buffer.alloc(4), 0, 0, cb)`,
      fillWindow: `${C}.randomFill(Buffer.alloc(4), 1, 2, cb)`,
      fillBadBuffer: `attempt(() => ${C}.randomFill(5, cb))`,
      fillBadCallback: `attempt(() => ${C}.randomFill(Buffer.alloc(4), 5))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/crypto-random-cache.ts',
    site: 'randomInt callback; the kinds behind crypto.ts',
    node: 'a tick when the random cache has a draw, else the pool refills it first',
    gates: 3,
    cells: {
      int: `${C}.randomInt(4, cb)`,
      intCached: `${C}.randomInt(4); ${C}.randomInt(4, cb)`,
      intRange: `${C}.randomInt(1, 4, cb)`,
      intBadRange: `attempt(() => ${C}.randomInt(4, 4, cb))`,
      intBadCallback: `attempt(() => ${C}.randomInt(4, 5))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/util.ts',
    site: 'callbackify callbacks',
    node: 'process.nextTick from the promise’s reaction',
    gates: 2,
    cells: {
      callbackify: "require('util').callbackify(async () => 1)(cb)",
      callbackifyRejects: "require('util').callbackify(async () => { throw new Error('x') })(cb)",
      callbackifyRejectsNull: "require('util').callbackify(() => Promise.reject(null))(cb)",
      callbackifyNotFunction: "attempt(() => require('util').callbackify(5))",
      callbackifyNull: "attempt(() => require('util').callbackify(async () => 1)(null))",
      callbackifyNumber: "attempt(() => require('util').callbackify(async () => 1)(5))",
      callbackifyNoCallback: "attempt(() => require('util').callbackify(async () => 1)())",
      callbackifyNullUncaught: "require('util').callbackify(async () => 1)(null)",
      callbackifyThrows:
        "attempt(() => require('util').callbackify(() => { throw new Error('x') })(cb))",
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/fs-watch.ts',
    site: "FSWatcher 'close'",
    node: 'process.nextTick(emitCloseNT)',
    gates: 1,
    cells: {
      watchClose: `${FS}.watch('.').on('close', cb).close()`,
      watchCloseTwice: `{ const w = ${FS}.watch('.').on('close', cb); w.close(); w.close(); }`,
      watchMissing: `attempt(() => ${FS}.watch('/nope').close())`,
      watchOptionsGetter: `attempt(() => ${FS}.watch('.', { get persistent() { console.log('get'); return false } }).close())`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/null-net-stubs.ts',
    site: 'dns.lookup, dns.promises.lookup',
    node: 'an address answers on a tick (callback) or at once (promise); a name asks the pool',
    gates: 3,
    cells: {
      lookupName: `${DNS}.lookup('localhost', cb)`,
      lookupAddress4: `${DNS}.lookup('127.0.0.1', cb)`,
      lookupAddress6: `${DNS}.lookup('::1', cb)`,
      lookupEmpty: `${DNS}.lookup('', () => { console.log('CB'); process.exitCode = 9 })`,
      lookupOptions: `${DNS}.lookup('127.0.0.1', { family: 4 }, cb)`,
      lookupNoCallback: `attempt(() => ${DNS}.lookup('localhost'))`,
      lookupBadCallback: `attempt(() => ${DNS}.lookup('localhost', 5))`,
      lookupAddressNoCallback: `attempt(() => ${DNS}.lookup('127.0.0.1'))`,
      lookupUncaught: `${DNS}.lookup('localhost')`,
      promiseName: `settled(${DNS}.promises.lookup('localhost'))`,
      promiseAddress4: `settled(${DNS}.promises.lookup('127.0.0.1'))`,
      promiseAddress6: `settled(${DNS}.promises.lookup('::1'))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/null-net-stubs.ts',
    site: 'readline cursor callbacks',
    node: 'the write callback’s tick; the callback is validated in the call',
    gates: 1,
    cells: Object.fromEntries(
      [
        ['cursorTo', '0, 0, '],
        ['moveCursor', '1, 1, '],
        ['clearLine', '0, '],
        ['clearScreenDown', ''],
      ].flatMap(([name, args]) => [
        [name, `${RL}.${name}(process.stdout, ${args}cb)`],
        [`${name}Bad`, `attempt(() => ${RL}.${name}(process.stdout, ${args}5))`],
        [`${name}Null`, `attempt(() => ${RL}.${name}(null, ${args}cb))`],
        [`${name}Undefined`, `attempt(() => ${RL}.${name}(undefined, ${args}cb))`],
      ]),
    ),
  },
  {
    file: 'packages/runtime-js/src/builtins/process-stdio-writer.ts',
    site: 'tty cursor callbacks',
    node: 'as readline’s',
    gates: 1,
    unreachable: 'stdout is no TTY on the isolate host: the methods are absent, as in Node',
  },
  {
    file: 'packages/runtime-js/src/builtins/fs-streams.ts',
    site: 'ReadStream: start, abort, next chunk, close',
    node: 'constructNT tick, then fs.open / read / close on the pool',
    gates: 4,
    cells: {
      read: `${FS}.createReadStream('q').on('data', cb).on('error', cb)`,
      readMissing: `${FS}.createReadStream('/nope').on('error', cb)`,
      readDestroy: `${FS}.createReadStream('q').on('close', cb).destroy()`,
      readBadPath: `attempt(() => ${FS}.createReadStream(5))`,
      readBadStart: `attempt(() => ${FS}.createReadStream('q', { start: -1 }))`,
      readOptionsGetter: `attempt(() => ${FS}.createReadStream('q', { get highWaterMark() { console.log('get'); return 4 } }))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/fs-streams.ts',
    site: 'WriteStream: open, write, end, close, their callbacks and errors',
    node: 'constructNT tick, then the pool; write-after-end errors on a tick',
    gates: 22,
    cells: {
      write: `{ const w = ${FS}.createWriteStream('w'); w.on('finish', cb); w.on('close', cb); w.end('x', cb); }`,
      writeMissing: `${FS}.createWriteStream('/nope/x').on('error', cb)`,
      writeAfterEnd: `{ const w = ${FS}.createWriteStream('w'); w.on('error', cb); w.end(); w.write('y', cb); }`,
      endTwice: `{ const w = ${FS}.createWriteStream('w'); w.on('error', cb); w.end('x'); w.end('y', cb); }`,
      writeDestroyed: `{ const w = ${FS}.createWriteStream('w'); w.on('close', cb); w.destroy(); w.write('y', cb); }`,
      writeBadChunk: `attempt(() => ${FS}.createWriteStream('w').write(5))`,
      writeBadPath: `attempt(() => ${FS}.createWriteStream(5))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/fs.ts',
    site: 'fs.read of stdin, refused',
    node: 'the pool',
    gates: 1,
    cells: {
      readStdin: `${FS}.read(0, Buffer.alloc(1), cb)`,
      readStdinBadCallback: `attempt(() => ${FS}.read(0, Buffer.alloc(1), 0, 1, null, 5))`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/process-stdin-reader.ts',
    site: 'stdin reads and pump',
    node: 'the pool; a handle’s read',
    gates: 6,
    cells: {
      stdinData: "process.stdin.on('data', cb)",
      stdinEnd: "process.stdin.on('end', cb).resume()",
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/zlib.ts',
    site: 'async codec callbacks',
    node: 'the pool',
    gates: 1,
    unreachable: OTHER_HOSTS,
  },
  {
    file: 'packages/runtime-js/src/builtins/child_process-child.ts',
    site: "a started child's 'spawn'; a kill's 'exit'; a failed spawn's events; a same-realm child's 'close'",
    node: 'process.nextTick(onSpawnNT); the child’s handle (onexit); process.nextTick(onErrorNT)',
    gates: 4,
    unreachable: OTHER_HOSTS,
  },
  {
    file: 'packages/runtime-js/src/builtins/child_process-spawn-lifetime.ts',
    site: "spawn with an already aborted signal: the kill and 'error'",
    node: 'process.nextTick(onAbortListener)',
    gates: 1,
    unreachable: OTHER_HOSTS,
  },
  {
    file: 'packages/runtime-js/src/builtins/worker_threads.ts',
    site: "Worker start, 'error' (a failed start, a thread's fatal error), 'exit' (the thread's end)",
    node: 'the worker’s message port',
    gates: 6,
    unreachable: OTHER_HOSTS,
  },
  {
    file: 'packages/io/src/streams/readable.ts',
    site: 'Readable steps',
    node: 'process.nextTick; a push, an end and read() act inside the call',
    gates: 9,
    family: 'stream',
  },
  {
    file: 'packages/io/src/streams/node-flowing.ts',
    site: 'resume_, updateReadableListening, kSync',
    node: 'process.nextTick; a listener’s way in and out decides, the flags are Node’s',
    gates: 10,
    family: 'stream',
  },
  {
    file: 'packages/io/src/streams/readable-async-iterator.ts',
    site: 'the async iterator',
    node: 'read(), then a tick’s readable',
    gates: 3,
    family: 'stream',
  },
  {
    file: 'packages/io/src/streams/callable-constructor.ts',
    site: "a 'readable' listener's first read",
    node: 'process.nextTick',
    gates: 1,
    family: 'stream',
  },
  {
    file: 'packages/io/src/streams/duplex.ts',
    site: 'a late end() callback of a destroyed Duplex',
    node: 'process.nextTick',
    gates: 1,
    cells: {
      lateEnd: `${ST} { const d = new stream.Duplex({ read() {}, write(c, e, f) { f() } }); d.on('error', () => {}); d.destroy(new Error('x')); d.end(cb); }`,
    },
  },
  {
    file: 'packages/runtime-js/src/builtins/host-async-hold.ts',
    site: 'WebAssembly.compile / instantiate of bytes (isolate guest)',
    node: 'V8’s platform task; arguments and options are read inside the call',
    gates: 0,
    cells: Object.fromEntries(
      ['compile', 'instantiate'].flatMap((name) => {
        const bytes = 'new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])';
        const options = name === 'compile' ? '' : '{}, ';
        return [
          [name, `settled(WebAssembly.${name}(${bytes}))`],
          [`${name}Invalid`, `settled(WebAssembly.${name}(new Uint8Array(3)))`],
          [`${name}Empty`, `settled(WebAssembly.${name}(new Uint8Array(0)))`],
          [`${name}NoBytes`, `settled(WebAssembly.${name}(5))`],
          [
            `${name}Getter`,
            `settled(WebAssembly.${name}(${bytes}, ${options}{ get builtins() { cb('get'); return [] } }))`,
          ],
          [
            `${name}GetterThrows`,
            `settled(WebAssembly.${name}(${bytes}, ${options}{ get builtins() { throw new Error('g') } }))`,
          ],
          [
            `${name}Unhandled`,
            `WebAssembly.${name}(${bytes}, ${options}{ get builtins() { throw new Error('g') } })`,
          ],
        ];
      }),
    ),
  },
  {
    file: 'packages/isolate-guest/src/guest/platform-tasks.ts',
    site: 'Atomics.waitAsync, FinalizationRegistry (isolate guest)',
    node: 'V8’s platform task',
    gates: 0,
    cells: {
      waitAsync:
        '{ const a = new Int32Array(new SharedArrayBuffer(4)); settled(Atomics.waitAsync(a, 0, 0).value); Atomics.notify(a, 0); }',
      waitAsyncTimeout:
        '{ const a = new Int32Array(new SharedArrayBuffer(4)); settled(Atomics.waitAsync(a, 0, 0, 1).value); }',
      waitAsyncAtOnce:
        '{ const a = new Int32Array(new SharedArrayBuffer(4)); console.log(Atomics.waitAsync(a, 0, 1).value); }',
      registry:
        '{ const r = new FinalizationRegistry(cb); r.register({}, 1); let k; for (let i = 0; i < 200; i++) k = new Array(20000).fill(i); }',
    },
  },
  {
    file: 'packages/isolate-guest/src/guest/node-blob/byte-store.ts',
    site: 'Blob reads (isolate guest)',
    node: 'in memory: SetImmediate of the reader; a file: the pool',
    gates: 1,
    cells: {
      blobText: "settled(new Blob(['hi']).text())",
      blobArrayBuffer: "settled(new Blob(['hi']).arrayBuffer())",
      blobEmpty: 'settled(new Blob([]).text())',
      openAsBlob: `settled(${FS}.openAsBlob('q').then((b) => b.text()))`,
      openAsBlobSlice: `settled(${FS}.openAsBlob('q').then((b) => b.slice(0, 1).arrayBuffer()))`,
      openAsBlobCopy: `settled(${FS}.openAsBlob('q').then((b) => new Blob([b, 'x']).text()))`,
      openAsBlobSize: `settled(${FS}.openAsBlob('q').then((b) => b.size))`,
    },
  },
];
