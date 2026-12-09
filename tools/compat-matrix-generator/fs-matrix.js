// `docs/public/compat/fs.md` static inventory (split from `cli.js`, file-size ratchet).
export const fsMatrix = {
  file: 'fs.md',
  title: 'Compatibility matrix — `node:fs`',
  intro:
    'Public claim surface for the runtime-local `node:fs` subset over rifty VFS. Rows cite existing conformance and node-parity coverage.',
  rows: [
    [
      '`readFileSync` / `writeFileSync`',
      '⚠️',
      "A small `readFileSync` result is its own `ArrayBuffer` at offset 0 (Node: a pool slice; `backlog/runtime-js/buffer-alloc-unsafe-pool`). utf8 strings; any TypedArray/DataView (incl. offset and SharedArrayBuffer views) writes its raw bytes, copied: the file never shares memory with a program buffer, written or read (`fs/write-read-buffer-ownership`, `fs/write-array-buffer-view-kinds`); a view's memory and length as Node reads them (`fs/write-view-bytes-intrinsics`). The copy is one memcpy: on the no-COI SDK, whose store copies too, `writeFileSync` of 16 MiB takes 4.8 ms (was 3.3); Workbench, in-process and isolate within noise",
    ],
    [
      'a path that is neither a string, a `Buffer` nor a `URL`',
      '⚠️',
      '`fs.readFileSync({})` throws a code-less `TypeError: fs path must be string, Buffer, or URL` (Node `ERR_INVALID_ARG_TYPE` naming the argument); a URL-like object (a truthy `href`, a `protocol`, no `auth`/`path`), which Node reads as a file URL, is refused the same way (`backlog/runtime-js/fs-path-invalid-arg-type`)',
    ],
    [
      'write `data` that is neither a string nor an ArrayBufferView',
      '⚠️',
      "An `ArrayBuffer`/`SharedArrayBuffer` is Node's `ERR_INVALID_ARG_TYPE` on the sync and `fs.promises` entries (`fs/write-array-buffer-refused`; callback `writeFile` hands it to the callback, Node throws). A number writes an empty file; `null`/`undefined` leave a file whose `statSync`/`readFileSync` throw a code-less `TypeError`; an Array or other object writes its elements' bytes; a `Proxy` over a view throws a code-less `TypeError` (Node: `ERR_INVALID_ARG_TYPE`, callback forms synchronously); `writeSync`/`write` refuse them without a code — `backlog/runtime-js/fs-write-data-argument-types`. A program that patched `%TypedArray%.prototype` members or replaced global `Uint8Array`/`DataView`/`ArrayBuffer` writes as Node in-process and in the isolate (`fs/write-view-bytes-patched-intrinsics`); on Workbench and the SDK the store transport fails — `backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics`",
    ],
    ['`mkdirSync({ recursive })`', '✅', 'Creates parent directories'],
    [
      '`mode` of `writeFile*` / `appendFile*` / `mkdir*` / `open*` / `createWriteStream`, `mkdtemp*`; `chmod`/`fchmod`, `process.umask`',
      '✅',
      'As Linux (ADR-0596): umask 0o022, new file 0o644, dir 0o755, `mode & ~umask` (`mkdtemp` 0o700); `chmod`/`fchmod` and promise forms, `lchmod` absent (`promises.lchmod` `ERR_METHOD_NOT_IMPLEMENTED`); `stat.mode` carries the type bits; modes kept by rename, copy, persistence and reload. Parity `fs/modes-umask-create`, `fs/chmod-family`, `fs/write-file-atomic-modes`',
    ],
    [
      'permission bits enforced (`EACCES`, `access` `R_OK`/`W_OK`/`X_OK`)',
      '⚠️',
      'Carried, not enforced: a 0o444 file is writable, a 0o000 one readable; `access` answers from the owner bits (`fs/access-modes`). Enforcement — `backlog/vfs/mode-enforcement`',
    ],
    [
      'modes on the per-file OPFS layout (`files`: SDK `initBackend()` without storage, worker boot without storage)',
      '⚠️',
      "Kept in memory, lost on reload; `symlink` throws `NotImplementedError('opfs.files.symlink')`. The replica layout (Workbench, playground) persists modes and links — `backlog/vfs/opfs-files-layout-modes-links`",
    ],
    [
      '`readdirSync` / `Dirent[]`',
      '✅',
      'Sorted names; `withFileTypes`; `{ recursive: true }` BFS walk + `Dirent.parentPath` (no removed-in-v24 `path` alias)',
    ],
    [
      '`existsSync` / `statSync`',
      '⚠️',
      'Numeric `Stats` shape/entry identity and `throwIfNoEntry: false` parity; rename ctime transitions remain incomplete (`runtime-js/fs-stats-node-fields`), atime-value fidelity separately tracked.',
    ],
    ['`rmSync({ recursive })`', '✅', 'Tree removal'],
    [
      '`copyFileSync` / `renameSync` / `cpSync`',
      '✅',
      "`COPYFILE_EXCL`, recursive copy, mtime-preserving rename; `cp` `{ filter, force, errorOnExist, preserveTimestamps }`; links: copied as links (relative targets made absolute unless `verbatimSymlinks`), `dereference` as Node's (a filterless `cpSync` tree ignores it for children, as Node's native walk) — `fs/cp-symlinks`; path checks before writing (same entry, directory ↔ non-directory, a link to a directory included, a tree into itself), `promises.cp` on every entry — `fs/cp-check-paths`",
    ],
    [
      '`openAsBlob(path[, { type }])`',
      '✅',
      'Reads VFS bytes into a resolved Blob (default type `""`)',
    ],
    [
      '`lutimesSync` / `futimesSync` / `futimes`',
      '✅',
      "lutimes sets a link's own times (syscall `lutime`); futimes resolves fd→path, `EBADF` (syscall `futime`) on a bad fd",
    ],
    [
      '`utimesSync` / `lutimesSync` / `futimesSync` sub-millisecond times',
      '⚠️',
      'Cut to whole milliseconds (Node keeps them: 100 ns measured on APFS) — `backlog/runtime-js/utimes-sub-millisecond-truncated`',
    ],
    ['Encoding reads', '✅', 'utf8, utf16le, latin1/ascii, hex parity cases'],
    ['Path resolution with `process.cwd()`', '✅', 'Relative fs paths anchor at runtime cwd'],
    ['Callback `readFile` / `writeFile`', '✅', 'Node-style error-first callbacks'],
    [
      'Async completion turn (callbacks, `fs.promises`)',
      '⚠️',
      "As Node's threadpool round trip: every call takes an operation turn, then an I/O completion turn, so a chain of fs calls yields to timers and the immediates queued beside a call run first; a callback form fixes its options, path and positions at the call and throws a non-function callback there (`makeCallback`); the process end (`exit()`, a fatal error) runs submitted operations, no callback (Node joins its pool); `Dir` reads one batch of `bufferSize` per request, the rest on `process.nextTick`; cost: one more host turn per call than main's microtask chain (PR #468 cost table), a one-turn path where rifty knows the turn is not poll tried and dropped (`backlog/runtime-js/loop-phase-of-current-turn`). Declared: one round trip per call, so a multi-round-trip `writeFile` differs where Node opens first — bytes mutated in a `setImmediate` (rifty `1,2,3`; Node races — both results from the main module, a timer or an immediate, `9,9,9` in every measured run from an `fs.stat` callback), `writeFile` + `exit()` in one tick (Node `\"\"`, rifty the data; so an abort inside an `'exit'` listener is too late: Node writes nothing, rifty all of them): `backlog/runtime-js/fs-async-op-io-rounds`; `fs.read(0)` (stdin) keeps its own path, its callback outside the turn: `backlog/runtime-js/fs-read-stdin-turn`; the order of a completion against timers and immediates is Node's on the in-process host; Workbench/SDK run a due 0 ms timer before an immediate queued in an fs callback, the isolate either way by race (a `promises.readFile` callback's immediate-before-timer, Node's and main's on Workbench/SDK, is now the timer first), and every call takes two turns, so where Node races (the pool done or not by the next poll: a call from a timer, an immediate, the main module) rifty gives the late order; from a timer in-process also `I,cb,T`, which Node never gave: `backlog/runtime-js/loop-phase-of-current-turn`. Parity `fs/callback-turn-order`, `fs/callback-phase-order`, `fs/async-arguments-at-call`, `fs/dir-read-turns`",
    ],
    [
      'Buffer mutated while an async write is pending',
      '⚠️',
      "A mutation after the write completed never reaches the file; one in the caller's synchronous turn or a microtask after `promises.writeFile`/`appendFile`, callback `writeFile`/`appendFile`, or a `WriteStream` write before `open`, lands, as in Node (`fs/async-write-buffer-moment`, `fs/callback-turn-order`). Not Node: an open `WriteStream` takes the bytes at the call — `backlog/runtime-js/fs-write-stream-node-source`; one in a `setImmediate` after a multi-round-trip write never lands in rifty; in Node it lands by race, in every measured run when the call is made from an `fs.stat` callback — `backlog/runtime-js/fs-async-op-io-rounds`. After `fs.write(fd)` a mutation in the caller's turn, a microtask or a `nextTick` races in Node's threadpool (macOS mostly 9,9,9; Linux CI 1,2,3), not pinned",
    ],
    [
      'Callback `fs.appendFile` / `fs.rm`',
      '⚠️',
      'Over their `fs.promises` forms, in the I/O turn shape above; `rm` checks its options at the call. Declared: a `data` that is not a string or view (`appendFile(p, 123, cb)`) is not refused (Node `ERR_INVALID_ARG_TYPE`): `backlog/runtime-js/fs-write-data-argument-types`; an fd instead of the path (`appendFile(fd, data, cb)`, also `writeFile(fd, …)`, `appendFileSync(fd, …)`) throws a non-Node `TypeError` (Node writes through the fd): `backlog/runtime-js/fs-write-file-family-fd-target`. Parity `fs/append-file-rm-callbacks`',
    ],
    [
      '`signal` of `readFile` / `writeFile` / `appendFile` and their `fs.promises` forms',
      '⚠️',
      "Node v24.16.0's checks (`validateAbortSignal`, `checkAborted`) on every host: a bad `signal` is `ERR_INVALID_ARG_TYPE` (an object without `aborted`, `{}`, too; fs/promises' second, unnamed check gives Node's own `ERR_INTERNAL_ASSERTION`); aborted before the call, `AbortError` (`cause` = `reason`), the callback called inside the call, nothing written; `abort()` in the same tick or a microtask, `AbortError`, a write leaving only what its open made (`w` empty, `a` as it was); a path read makes main's one store call and, in the same turn, the late option reads, fs/promises' `StringDecoder` and the decode; in the settling turn the abort check (an abort in an immediate is `AbortError`; it wins over a directory's `EISDIR` under a non-writing flag and a non-readable flag's `EBADF`, as Node's), then that failure or the decoded result (a `signal` put into `options` after the call, by an immediate, is not seen: that item); a caller's-fd read aborted before it runs yields no bytes and no error, as Node's; a live, never-aborted signal is no signal (matrix `fs/file-signal-live-equals-none`); a signal adds no store call (`fs-signal-vfs-calls.test.ts`). A call without a signal is main's, except (towards Node): a non-int32 number as the path is `ERR_INVALID_ARG_TYPE` (main `EBADF` / a code-less `TypeError`); the promise forms refuse a caller's fd (`ERR_INVALID_ARG_TYPE`: a program passing an fd to `fs.promises.readFile` worked on main and is refused, as in Node); `promises.readFile(…, { encoding: 'buffer' })` of a directory, with `w`/`a`, or of a missing file with a creating flag is `ERR_UNKNOWN_ENCODING` (main `EISDIR`/`EBADF`); `promises.readFile` with an encoding builds a `StringDecoder`, so it calls `Buffer.alloc` live, as Node's (main did not); Parity `fs/file-signal` (in-process, isolate `exec`/`runCode`, Workbench and SDK `node-file-parity` row `fs-file-signal`; Node 300/300 per row); rows `fs-signal-exit*`, `fs-no-signal-stacks`. Not Node, one declared class (`backlog/runtime-js/fs-async-op-io-rounds`, Node's open is its own round trip): an abort after the operation's first host turn — an immediate, a timer, a sibling fs completion — is too late for a write (it completes `ok` with its data) or a caller's-fd read (its bytes delivered); Node, called from an fs completion, stops (`ABORT_ERR`, the open alone), from a timer or an immediate it races (counts by calling context: that item); a path read sharing such a signal is `ABORT_ERR` where Node's has finished `ok`; Node checks `aborted` before each 512 KiB chunk and can stop mid-way, rifty performs the operation whole — a write and an fd read check a fixed number of times, a path read checks as often as Node's but on bytes already read (it stops nothing mid-way); any other store failure (`EIO`, a file unlinked mid-read by another party) is reported even when the signal was aborted (Node, opening first: `ABORT_ERR` when it came after its open — fault rows `fs-signal.fault.test.ts`); a write reads `signal`/`aborted` before its open (a throwing getter: Node's file opened, its callback form an uncaught error; rifty's file as it was, the callback gets it); a read takes its bytes before Node's late reads (a file rewritten in an `encoding` getter: Node the new content, rifty the old) (rows `fs-signal-too-late-*`, `file-signal-too-late-program.ts`, every host; Node's distributions there). On browser hosts the `cause` of a signal aborted without a reason carries the browser's message (`signal is aborted without reason`, Node `This operation was aborted`) — `backlog/runtime-js/host-abort-signal-default-reason-message`. Bad `data` is checked after the signal, and a zero-byte promise write to a read-only flag is `EBADF` (`backlog/runtime-js/fs-write-data-argument-types`); a bad fd's or a bogus flag's error (`backlog/runtime-js/fs-read-argument-errors-not-node`); an fd target of a write (`backlog/runtime-js/fs-write-file-family-fd-target`).",
    ],
    [
      '`signal` through a `Proxy` over an `AbortSignal` (browser hosts)',
      '❌',
      "The host's native `AbortSignal` getter rejects a Proxy receiver: `fs` reading `aborted` throws `TypeError: Illegal invocation` on Workbench and SDK, where Node (and main, which never read it) works; in-process and in the isolate (Node's `AbortSignal`) it works. Row `fs-signal-host-proxy` — `backlog/runtime-js/host-abort-signal-proxy-brand-check`.",
    ],
    [
      '`fs.promises` file ops',
      '✅',
      '`readFile`, `writeFile`, `appendFile`, `readdir`, `copyFile`, `rename`, `rm`, `access`',
    ],
    [
      'fd table',
      '✅',
      "`open`/`close`/`read`/`write`/`fstat`/`ftruncate`; sequential and positional IO; `read`/`readSync` move only their range on every host, `bigint` positions (ADR-0576, `fs/read-positional`). Writes as Node v24.16.0 on Linux: a position that is not a safe integer >= 0 (`NaN`, a bigint, a string, …) is the fd's offset (`fs/fd-position-values`); zero bytes change nothing (`fs/fd-write-zero-length`); an append fd writes at the end whatever the position, and a write at a position leaves the offset (`fs/fd-append-positional-write`)",
    ],
    [
      'fd reads after `unlink` / rename',
      '⚠️',
      'No open-file handle (Node keeps the inode; ADR-0576): a read through an fd after its file is unlinked or renamed away is `ENOENT`; the fd reads and writes a file later put at its path — by a rename-over, by `copyFile`/`promises.copyFile` or `writeFileSync` after an unlink, by a `cpSync` tree without a filter writing in place over a different file put there (Node: the old file). Owner: `backlog/vfs/fs-sync-fd-api-and-fsync-durability`.',
    ],
    [
      '`cp` over an existing file',
      '⚠️',
      "Where Node unlinks it first (a file; a `promises.cp` tree; a `cpSync` tree with a `filter`; not `copyFile`, not a `cpSync` tree without a filter: in place, as Node), this process's fds on a file the copy writes over, or on a path whose file they lost before the copy and that it creates (any `cp` form), are `ENOENT` permanently for read, write, `fstat`, `ftruncate`, `futimes`, sync and callback (Node: the old file), never the new file, also with a write racing the copy; a copy rifty refuses before calling the store leaves them (`fs/cp-replaces-file`). Declared (`backlog/runtime-js/fs-cp-replaced-file-identity`): the destination keeps its `ino` and `birthtime`; once the store is called the fds are `ENOENT` whatever it answers — also after a copy it refuses (quota, a claim path, a refused file) or stops midway, and when the same bytes are copied again (Node reads the old bytes); the file renamed back does not revive the fd; an fd of another process or worker realm sees the new file; a failed copy leaves the old file.",
    ],
    [
      '`fs` on stdio descriptors 0–2',
      '⚠️',
      'COI: `read`/`readSync`/`readFileSync(0)`, `fstatSync(0)` (FIFO/character mode), `closeSync(0)` and `write`/`writeSync(1\\|2)` use raw descriptors; writes bypass replaced `process.stdout.write`. Pipe positions throw `ESPIPE`. Kernel pull stdin (ADR-0542); `tests/browser-unit/fs-stdio-fds.spec.ts`, `tests/browser-unit/file-stdout.spec.ts`.',
    ],
    [
      'No-COI synchronous stdin',
      '❌',
      "`readSync`/`readFileSync(0)` throw `NotImplementedError('fs.readSync.stdin')`: no-COI children receive push-MessagePort stdin, without a pull pipe. Async `fs.read(0)` and `process.stdin` work.",
    ],
    ['`truncate` / zero fill', '✅', 'Sync and promises paths'],
    ['`mkdtemp` / `opendir`', '✅', 'Sync and promises; async directory iteration'],
    [
      '`Dir#entries()`',
      '❌',
      "Node's alias of `dir[Symbol.asyncIterator]` reads `undefined`; `for await (const e of dir)` works — backlog `runtime-js/builtin-alias-members`",
    ],
    [
      '`createReadStream` / `createWriteStream`',
      '⚠️',
      "Async `Vfs.openReadable` first, cwd-resolved paths, chunked reads, write flags (`w`/`a`/`x`/`r+` subset), read-stream abort `signal` (Node event order incl. pre-abort), TypedArray/DataView chunks, string-options overload (`createReadStream(p, 'utf8')` emits strings; `createWriteStream(p, 'base64')` decodes string writes, per-write encoding overrides), destroy() on Node's write-dispatch boundary (in-flight bytes land + 'error'; pre-dispatch discards silently), pipe and `end` parity tests. Gap: `ReadStream.pipe` ignores options and always calls `dest.end()` (`{ end: false }` still ends; `pipe(process.stdout)` throws `dest.end is not a function`) — backlog `runtime-js/fs-readstream-pipe-node-options`; `ReadStream`/`WriteStream` have no `close()` and `ReadStream` is not async-iterable (`TypeError`; exceljs `xlsx.readFile`) — backlog `runtime-js/fs-stream-close-method-missing`; `fs.WriteStream`/`fs.ReadStream` are ES classes, so `fs$WriteStream.apply(this, args)` (graceful-fs `createWriteStream`/`createReadStream`, fstream) throws `Class constructor FileWriteStream cannot be invoked without 'new'` — backlog `runtime-js/fs-stream-class-call-shape`",
    ],
    [
      'Stream unsupported options',
      '❌',
      '`fd`, custom `fs`, write-stream `start`, write-stream `signal`, `autoClose:false`, and non-`r` read-stream flags throw `NotImplementedError` — no silent accept-and-ignore; invalid options/encoding args are Node-shaped `ERR_INVALID_ARG_TYPE`/`ERR_INVALID_ARG_VALUE`',
    ],
    [
      '`fs.watch`',
      '⚠️',
      'Conformance covered as cooperative VFS watch subset, not OS-native watcher semantics; `null` options accepted, invalid encoding value rejected before target existence (Node order)',
    ],
    [
      '`fs.watchFile` / `fs.unwatchFile`',
      '✅',
      'Poll-based; listener receives the same `Stats` class `statSync` returns (missing target = one zeroed call, Node ENOENT contract); uint32 `interval` validation (`ERR_OUT_OF_RANGE`, 0 valid)',
    ],
    [
      '`fs.watch` buffer/exotic filename encodings',
      '❌',
      "`encoding:'buffer'` and non-UTF-8 filename encodings throw `NotImplementedError` only where Node would succeed (missing target stays `ENOENT`); UTF-8 string filenames are the claimed subset",
    ],
    [
      '`{ bigint: true }` stats (`statSync`/`lstatSync`/`fstatSync`/promises/`watchFile`)',
      '❌',
      "Throws `NotImplementedError('fs.<surface>.bigint')` AFTER Node-visible errors (missing target stays `ENOENT`, bad fd stays `EBADF`); number-shaped `Stats` are never returned for a BigIntStats request",
    ],
    [
      '`statfsSync`',
      '❌',
      "Present, every call throws: own enumerable member with Node's descriptor, so `import { statfsSync } from 'node:fs'` links (vitest 4.1.11 `cli-api`). A call throws `NotImplementedError('fs.statfsSync')` — no browser source for host filesystem statistics, never a fabricated value; `typeof` feature detection sees a function (ADR-0443). `statfs` / `promises.statfs` stay link-time misses. Parity: `modules/builtin-loud-members-link`",
    ],
    [
      'A NUL in a path; `utimes` edge times',
      '✅',
      "A NUL throws Node's `ERR_INVALID_ARG_VALUE` (`existsSync` answers `false`); `utimes` as Node 24.16.0: an invalid `Date` keeps the time, a negative number is now, a NaN/Infinity number is `ERR_INVALID_ARG_TYPE` — no non-finite time is stored. Parity: `fs/path-nul-and-utimes-edge-times`",
    ],
    [
      '`utimes` with a time past 2^63 ns',
      '⚠️',
      "Node's darwin answer on every host: saturates at ±2^63 ns, its sign as libuv's (a string below −2^63 s wraps to the top). Node on Linux refuses with `EINVAL`, rifty stores the time. Parity compares it exactly on darwin hosts only: `fs/path-nul-and-utimes-edge-times`",
    ],
    [
      'symbolic links: `symlink`, `readlink`, `lstat`, `realpath` (+ `.native`), `Dirent.isSymbolicLink`, `opendir`, `rm`/`unlink`/`rename` of a link',
      '✅',
      'As Linux (ADR-0596): file/dir, relative/absolute and dangling links; a walk follows at most 40 (`ELOOP`); `..` after a link is physical; `rm -r` never follows; the module loader keys a module by its real path (CJS and ESM, no `--preserve-symlinks`). Parity `fs/symlink-basic`, `fs/symlink-walks`, `fs/realpath-links`, `fs/readdir-opendir-links`, `fs/dotdot-physical`, `modules/symlinked-packages-*`, `modules/pnpm-layout`, `modules/pnpm-express-real`',
    ],
    [
      '`link`/`linkSync`, `promises.link` (hard links)',
      '❌',
      "Present, every call throws `NotImplementedError('fs.<name>')`: the VFS has no hard links (ADR-0596) — `backlog/runtime-js/fs-hard-links`",
    ],
    [
      'Durable `fsync` / inode-like open-unlink semantics',
      '❌',
      'Tracked as VFS fd durability residual',
    ],
    [
      'Full `FileHandle` object API',
      '❌',
      'Tracked separately; high-frequency fd wall covered first',
    ],
  ],
  tests: [
    '`tests/conformance/builtins/fs.test.ts`',
    '`tests/conformance/builtins/fs-realpath-readdir.test.ts`',
    '`tests/conformance/builtins/fs-streams.test.ts`',
    '`tests/conformance/builtins/shared-vfs.test.ts`',
    '`tests/conformance/builtins/fs-watch.test.ts`',
    '`tools/node-parity-runner/cases/fs/*.case.ts`',
  ],
  limitations: [
    '`O_SYNC`, `O_DSYNC`, reflink constants and unsupported numeric flag bits are intentionally absent or rejected.',
    'VFS-level durability beyond OPFS write-through remains a separate lower-layer design.',
  ],
};
