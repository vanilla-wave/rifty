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
      "A small `readFileSync` result is a pool slice as Node (`Buffer.allocUnsafe(size)`; an empty file spends 8 KiB of it, a `'utf8'` read none, another encoding as Node); callback/promise `readFile` and stream chunks are their own stores, as Node (parity `fs/read-write-buffer-pool`), but for a caller's fd: callback `readFile(fd)` is a pool slice (Node: its own store), and `readFileSync(fd)` from an offset into the file a pool slice of what is left, empty at the end (Node: a view of a store of the file's size; `backlog/runtime-js/fs-js-layer-from-node-sources`). utf8 strings; any TypedArray/DataView (incl. offset and SharedArrayBuffer views) writes its raw bytes, copied: the file never shares memory with a program buffer, written or read (`fs/write-read-buffer-ownership`, `fs/write-array-buffer-view-kinds`); a view's memory and length as Node reads them (`fs/write-view-bytes-intrinsics`). The copy is one memcpy: on the no-COI SDK, whose store copies too, `writeFileSync` of 16 MiB takes 4.8 ms (was 3.3); Workbench, in-process and isolate within noise",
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
      'Numeric `Stats` shape/entry identity and `throwIfNoEntry: false` parity; `{ bigint: true }` is a `BigIntStats` as Node on every stat form (see its row); rename ctime transitions remain incomplete (`runtime-js/fs-stats-node-fields`), atime-value fidelity separately tracked.',
    ],
    ['`rmSync({ recursive })`', '✅', 'Tree removal'],
    [
      '`copyFileSync` / `renameSync` / `cpSync`',
      '✅',
      "`COPYFILE_EXCL`, recursive copy, mtime-preserving rename; `cp` `{ filter, force, errorOnExist, preserveTimestamps }`; links: copied as links (relative targets made absolute unless `verbatimSymlinks`), `dereference` as Node's (a filterless `cpSync` tree ignores it for children, as Node's native walk) — `fs/cp-symlinks`; path checks before writing (same entry, directory ↔ non-directory, a link to a directory included, a tree into itself), `promises.cp` on every entry — `fs/cp-check-paths`. `COPYFILE_FICLONE` copies; `COPYFILE_FICLONE_FORCE` is Node's answer on a filesystem without reflinks (compared: Node 24.16.0 on Linux ext4): the open's errors first, then `ENOTSUP` (errno -95) with the destination removed, a file onto itself succeeds — the VFS has no reflinks, so never the clone Node makes on btrfs/XFS/APFS (`fs/copyfile-ficlone-force`)",
    ],
    [
      '`openAsBlob(path[, { type }])`',
      '⚠️',
      'Reads VFS bytes into a resolved Blob (default type `""`); a path it cannot open throws at the call, as Node (`fs/open-as-blob`). Read eagerly: a later change of the file leaves the Blob readable (Node: `NotReadableError`), and a directory is refused at the open (Node opens it, its read rejects `NotReadableError`) — `backlog/runtime-js/fs-open-as-blob-eager-read`',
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
      'Over their `fs.promises` forms, in the I/O turn shape above; `rm` checks its options at the call. Declared: a `data` that is not a string or view (`appendFile(p, 123, cb)`) is not refused (Node `ERR_INVALID_ARG_TYPE`): `backlog/runtime-js/fs-write-data-argument-types`; an fd instead of the path (`appendFile(fd, data, cb)`, `writeFile(fd, …)`, their sync forms) writes through the fd at its offset (`O_APPEND`: its end), no open, no truncation; zero bytes to a read-only fd are `EBADF` in the callback forms, nothing in the sync ones, as Node. Parity `fs/append-file-rm-callbacks`, `fs/module-members-real`, `fs/file-signal-live-equals-none`',
    ],
    [
      '`signal` of `readFile` / `writeFile` / `appendFile` and their `fs.promises` forms',
      '⚠️',
      "Node v24.16.0's checks (`validateAbortSignal`, `checkAborted`) on every host: a bad `signal` is `ERR_INVALID_ARG_TYPE` (an object without `aborted`, `{}`, too; fs/promises' second, unnamed check gives Node's own `ERR_INTERNAL_ASSERTION`); aborted before the call, `AbortError` (`cause` = `reason`), the callback called inside the call, nothing written; `abort()` in the same tick or a microtask, `AbortError`, a write leaving only what its open made (`w` empty, `a` as it was); a path read makes main's one store call and, in the same turn, the late option reads, fs/promises' `StringDecoder` and the decode; in the settling turn the abort check (an abort in an immediate is `AbortError`; it wins over a directory's `EISDIR` under a non-writing flag and a non-readable flag's `EBADF`, as Node's), then that failure or the decoded result (a `signal` put into `options` after the call, by an immediate, is not seen: that item); a caller's-fd read aborted before it runs yields no bytes and no error, as Node's; a live, never-aborted signal is no signal (matrix `fs/file-signal-live-equals-none`); a signal adds no store call (`fs-signal-vfs-calls.test.ts`). A call without a signal is main's, except (towards Node): a non-int32 number as the path is `ERR_INVALID_ARG_TYPE` (main `EBADF` / a code-less `TypeError`); the promise forms refuse a caller's fd (`ERR_INVALID_ARG_TYPE`: a program passing an fd to `fs.promises.readFile` worked on main and is refused, as in Node); `promises.readFile(…, { encoding: 'buffer' })` of a directory, with `w`/`a`, or of a missing file with a creating flag is `ERR_UNKNOWN_ENCODING` (main `EISDIR`/`EBADF`); `promises.readFile` with an encoding builds a `StringDecoder`, so it calls `Buffer.alloc` live, as Node's (main did not); Parity `fs/file-signal` (in-process, isolate `exec`/`runCode`, Workbench and SDK `node-file-parity` row `fs-file-signal`; Node 300/300 per row); rows `fs-signal-exit*`, `fs-no-signal-stacks`. Not Node, one declared class (`backlog/runtime-js/fs-async-op-io-rounds`, Node's open is its own round trip): an abort after the operation's first host turn — an immediate, a timer, a sibling fs completion — is too late for a write (it completes `ok` with its data) or a caller's-fd read (its bytes delivered); Node, called from an fs completion, stops (`ABORT_ERR`, the open alone), from a timer or an immediate it races (counts by calling context: that item); a path read sharing such a signal is `ABORT_ERR` where Node's has finished `ok`; Node checks `aborted` before each 512 KiB chunk and can stop mid-way, rifty performs the operation whole — a write and an fd read check a fixed number of times, a path read checks as often as Node's but on bytes already read (it stops nothing mid-way); any other store failure (`EIO`, a file unlinked mid-read by another party) is reported even when the signal was aborted (Node, opening first: `ABORT_ERR` when it came after its open — fault rows `fs-signal.fault.test.ts`); a write reads `signal`/`aborted` before its open (a throwing getter: Node's file opened, its callback form an uncaught error; rifty's file as it was, the callback gets it); a read takes its bytes before Node's late reads (a file rewritten in an `encoding` getter: Node the new content, rifty the old) (rows `fs-signal-too-late-*`, `file-signal-too-late-program.ts`, every host; Node's distributions there). On browser hosts the `cause` of a signal aborted without a reason carries the browser's message (`signal is aborted without reason`, Node `This operation was aborted`) — `backlog/runtime-js/host-abort-signal-default-reason-message`. Bad `data` is checked after the signal, and a zero-byte promise write to a read-only flag is `EBADF` (`backlog/runtime-js/fs-write-data-argument-types`); a bad fd's or a bogus flag's error (`backlog/runtime-js/fs-read-argument-errors-not-node`).",
    ],
    [
      '`signal` through a `Proxy` over an `AbortSignal` (browser hosts)',
      '❌',
      "The host's native `AbortSignal` getter rejects a Proxy receiver: `fs` reading `aborted` throws `TypeError: Illegal invocation` on Workbench and SDK, where Node (and main, which never read it) works; in-process and in the isolate (Node's `AbortSignal`) it works. Row `fs-signal-host-proxy` — `backlog/runtime-js/host-abort-signal-proxy-brand-check`.",
    ],
    [
      '`fs.promises` file ops',
      '✅',
      "`readFile`, `writeFile`, `appendFile` (a `FileHandle` in the path's place: from its offset), `readdir`, `copyFile`, `rename`, `rm`, `rmdir`, `cp`, `access`, `utimes`, `lutimes`, `mkdtempDisposable` (below Chromium 127, rifty defines `Symbol.asyncDispose` = `Symbol.for('nodejs.asyncDispose')` in owned worker realms matching Node v20.19 so downleveled `await using` disposes cleanly; unowned/page-realm direct calls keep `Symbol` untouched and fail loudly without a pre-load polyfill), `open` (row `FileHandle`); `lchmod` rejects `ERR_METHOD_NOT_IMPLEMENTED` as Node on Linux. Parity `fs/module-members-real`",
    ],
    [
      'fd table',
      '✅',
      "`open`/`close`/`read`/`write`/`readv`/`writev`/`fstat`/`ftruncate`/`fsync`/`fdatasync`, callback and sync; sequential and positional IO; `read`/`readSync` move only their range, `write`/`writeSync`/`writev` only their bytes on every host but OPFS persistence (row «fd write cost per host»), `bigint` positions (ADR-0576, `fs/read-positional`); `util.promisify` of `read`/`write`/`readv`/`writev` resolves Node's named objects (`fs/promisify-fd-shapes`). Writes as Node v24.16.0 on Linux: a position that is not a safe integer >= 0 (`NaN`, a bigint, a string, …) is the fd's offset (`fs/fd-position-values`); zero bytes change nothing (`fs/fd-write-zero-length`); an append fd writes at the end whatever the position, and a write at a position leaves the offset (`fs/fd-append-positional-write`)",
    ],
    [
      'fd and `WriteStream` reads and writes after `unlink` / rename',
      '⚠️',
      'No open-file handle (Node keeps the inode; ADR-0576): a read or write through an fd, or a `WriteStream` write (its `error` event), after its file is unlinked or renamed away is `ENOENT`; the fd or stream reads and writes a file later put at its path (a write at its own offset, the gap zero-filled; `fs-stream-path.fault.test.ts`) — by a rename-over, by `copyFile`/`promises.copyFile` or `writeFileSync` after an unlink, by a `cpSync` tree without a filter writing in place over a different file put there (Node: the old file). Owner: `backlog/vfs/fs-sync-fd-api-and-fsync-durability`.',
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
      '`Dir[Symbol.dispose]()` / `Dir[Symbol.asyncDispose]()`',
      '❌',
      'Absent on both browser hosts. Use `closeSync()` / `close()` — backlog `runtime-js/fs-dir-disposal`',
    ],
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
      '`{ bigint: true }` stats (`statSync`/`lstatSync`/`fstatSync`/callback/promises/`FileHandle.stat`/`watchFile`)',
      '✅',
      "Node's `BigIntStats`: keys in Node's order, every field a bigint, `*Ns` from the store's millisecond time (no finer source), `*Ms` = `*Ns` / 10^6, Date accessors settable, `is*` from the mode; errors keep their priority (`ENOENT`, `EBADF`). Parity `fs/stats-bigint`",
    ],
    [
      '`statfsSync`',
      '❌',
      "Present, every call throws: own enumerable member with Node's descriptor, so `import { statfsSync } from 'node:fs'` links (vitest 4.1.11 `cli-api`). A call throws `NotImplementedError('fs.statfsSync')` — no browser source for host filesystem statistics, never a fabricated value; `typeof` feature detection sees a function (ADR-0443). `statfs` / `promises.statfs` are present and throw the same way. Parity: `modules/builtin-loud-members-link`",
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
      'As Linux (ADR-0596): file/dir, relative/absolute and dangling links; a walk follows at most 40 (`ELOOP`), counted across its components; `..` after a link is physical; what a path asks for (a trailing `/` or final `.`: a directory, its link followed; the root `/`, `/.`, `/..`: `rmdir` `EBUSY`/`EINVAL`/`ENOTEMPTY`, `writeFile` `EISDIR`; the empty path `ENOENT`, every call) read once by vfs `askedPath` — not Node where a member checks its other arguments only after the path (374 of 1884 cells of `fs/path-argument-forms`, declared; `backlog/runtime-js/fs-argument-checks-before-path`); `rm -r` never follows; the module loader keys a module by its real path (CJS and ESM, no `--preserve-symlinks`). Parity `fs/link-walk-matrix` (+ async shards), `fs/link-hops-across`, `fs/walk-root`, `fs/string-trapped-read`, `fs/path-argument-forms`, `fs/path-argument-checks`, `fs/symlink-basic`, `fs/symlink-walks`, `fs/realpath-links`, `fs/readdir-opendir-links`, `fs/dotdot-physical`, `modules/symlinked-packages-*`, `modules/pnpm-layout`, `modules/pnpm-express-real`',
    ],
    [
      '`link`/`linkSync`, `promises.link` (hard links)',
      '❌',
      "Present, every call throws `NotImplementedError('fs.<name>')`: the VFS has no hard links (ADR-0596) — `backlog/runtime-js/fs-hard-links`",
    ],
    [
      '`fsync` / `fdatasync` (callback, sync, promise, `FileHandle.sync`/`datasync`)',
      '✅',
      "Answered by the store under the fd's path, never success before the bytes are as durable as the store makes them: a store nothing persists (in-process and isolate memory, an ephemeral Workbench, `LayeredFsSync`) succeeds at once; OPFS waits for the drain of every operation before the call and rejects `EIO` when it failed for the file or a directory above it; a child over the sync bridge (COI, no-COI) blocks on its owner's answer (`fs.fsync`). An fd whose file left its path still syncs, as Node. Fault rows `opfs-sync-fsync.fault.test.ts` (wait, `EIO`, reload after fsync reads the bytes, crash between writes), `sync-rpc-fs-write-range.test.ts`; parity `fs/module-members-real`",
    ],
    [
      '`fsyncSync` / `fdatasyncSync` in the realm that owns an OPFS store',
      '❌',
      "`NotImplementedError('fs.fsyncSync')`: the drain is asynchronous on the thread that runs it, so a sync wait would never end; the callback and promise forms wait (row above). Children of that owner are not affected",
    ],
    [
      'fd write cost per host',
      '⚠️',
      "A write by descriptor (`write`/`writeSync`/`writev`, `FileHandle.write`, a `WriteStream`'s burst, `writeFile`/`appendFile` on an fd) moves its bytes, not the file's (ADR-0576 correction 2026-12-09; counted at the store seam, `fs-write-cost.test.ts`): in-process and isolate memory write in place into a buffer that doubles; a COI or no-COI child sends pieces of at most 256 KiB, each its bytes + 14 + the path, the owner reads nothing (`sync-rpc-fs-write-range.test.ts`); a whole-file write's later 256 KiB chunks append on the owner without reading the file (base64 stays: `backlog/perf/fs-rpc-chunk-perf`). Not by range: an OPFS store copies the whole file per write in the `files` layout and once per commit in `replica` (`backlog/vfs/opfs-persist-by-range`); Workbench's publication of a child's write the Files view reads scans the project, O(project files) — a write to `/tmp`, `$HOME` or under `node_modules`/`.git`/`dist` publishes nothing (ADR-0599) (`backlog/perf/workbench-guest-write-cost-grows-with-project`); WASI `fd_write` rewrites the whole file (`backlog/runtime-wasi/wasi-fd-write-by-range`)",
    ],
    [
      'A write longer than 256 KiB from a child, seen by another realm mid-write',
      '⚠️',
      "It goes as pieces, each the next at the previous end: a reader in another realm between them sees the old length or a written prefix, never bytes not written; a failed piece (the file removed meanwhile) reports its error and leaves the pieces before it (Node: one `pwrite`, a reader sees all or what the kernel wrote). An `O_APPEND` write appends each piece: another realm's append between them lands between them, nothing is lost (Linux: one `write(2)`, the two appends never interleave). Fault rows `sync-rpc-fs-write-range.test.ts`",
    ],
    [
      '`fs.promises.open` / `FileHandle`',
      '⚠️',
      "Node's members over the fd table: `read`/`write`/`readv`/`writev` with a handle's offset or a position, `O_APPEND`, sparse writes; `readFile`/`writeFile`/`appendFile` from its offset; `stat` (`bigint`), `chmod`, `truncate`, `utimes`, `sync`/`datasync`, `close` (`'close'`, waits for running operations, `fd` -1, a second close), use after close `EBADF` named by the operation, `await using` (in owned Node workers rifty fills missing `Symbol.dispose` / `Symbol.asyncDispose` with Node v20.19's registry keys, so downleveled `await using` closes `FileHandle` on Chromium 108; direct unowned/page-realm calls leave `Symbol` untouched and fail loudly without a pre-load polyfill), `fs.promises.readFile`/`writeFile`/`appendFile` given a handle; a handle left unclosed is closed when collected with Node's two warnings (`unclosed-filehandle.test.ts`). Parity `fs/filehandle-methods`, `fs/filehandle-links-modes` (through a link and a dangling one), `fs/async-write-buffer-moment`, `fs/fd-arguments-mutated-after-call`. Named refusals (❌): `readableWebStream` and `getAsyncId` (`backlog/runtime-js/fs-filehandle-named-gaps`), `chown` (the VFS has no owners). `createReadStream`/`createWriteStream`/`readLines` equal Node in the isolate; on Workbench, the SDK and in-process they throw `NotImplementedError('fs.createReadStream.fd')` (`backlog/runtime-js/fs-read-stream-node-source`, `fs-write-stream-node-source`); `for await` over `readLines` in the isolate: `backlog/runtime-js/readline-interface-async-iterator`",
    ],
    [
      'A buffer detached or shrunk during an async fd read or write',
      '⚠️',
      "`FileHandle.read`/`write`/`readv`/`writev`/`writeFile`/`utimes` and `fs.read`/`write`/`readv`/`writev`/`futimes` take the fd, a view's memory and length, a buffer list, options and times at the call, as Node (parity `fs/fd-arguments-mutated-after-call`). A buffer `transfer()`ed, or `resize()`d below the requested range, before its I/O: rifty refuses with `NotImplementedError('<member>.bufferDetachedInFlight')` before writing or reading that request (`fs-held-at-call.test.ts`; a `writeFile` over 512 KiB keeps the chunks written before): JS cannot reach moved memory. Node v24.16.0: a plain buffer's `transfer()` keeps the memory (the bytes written, the moved buffer filled), a resizable one's races (`EFAULT` or stale bytes), a `resize()` writes zeros past the new length, `writeFile` writes its first 512 KiB chunk then rejects `RangeError`. A range left intact (a grown buffer, a zero-length request) works as Node. A buffer's contents changed after the call: Node races its threadpool (38/40 the changed bytes); rifty reads them at the I/O",
    ],
    [
      '`fs` / `fs.promises` module surface',
      '✅',
      "Every own name, descriptor and value type of Node v24.16.0's `fs` and `fs.promises`, both ESM namespaces, no silent `undefined` (`lchmod`/`lchmodSync` read `undefined` as Node on Linux; `FSWatcher` is not exported, as Node). A name Node adds or drops on a bump reds `fs/module-export-list`. Real: `accessSync` (its mode as `access`'s, row `mode`), `exists`, `rmdir`, `cp`, `utimes`/`lutimes`, `fsync`/`fdatasync`/`writev`/`readv` and sync forms, `mkdtempDisposable*`, `_toUnixTimestamp`, `F_OK`…`X_OK`, `FileReadStream`/`FileWriteStream`, `promises.open`; named refusals in the rows below and above",
    ],
    [
      '`chown`/`fchown`/`lchown` (callback, sync, `promises`), `FileHandle.chown`',
      '❌',
      "Present, every call throws `NotImplementedError('fs.<name>')`: the VFS has no owners. `chmod` family: row `mode` above; `lchmod` is `undefined` as Node on Linux",
    ],
    [
      '`glob`/`globSync`/`promises.glob`, `statfs`/`promises.statfs`, `promises.watch`, `Utf8Stream`',
      '❌',
      "Present, every call throws `NotImplementedError('fs.<name>')`: Node's glob is a full minimatch engine (`backlog/runtime-js/fs-glob-matchesglob-minimatch`); no host filesystem statistics in a browser realm (`statfsSync` row); `promises.watch` iterates Node's own FSEvent handle, which rifty's `fs.watch` has none of (`backlog/runtime-js/fs-filehandle-named-gaps`); `Utf8Stream` (Node's experimental SonicBoom port) not ported (`backlog/runtime-js/fs-filehandle-named-gaps`)",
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
    '`O_SYNC`, `O_DSYNC` and unsupported numeric flag bits are rejected; the VFS has no reflinks (`COPYFILE_FICLONE_FORCE` is `ENOTSUP`).',
    'An fd is bound to its path, not an inode: `backlog/vfs/fs-sync-fd-api-and-fsync-durability`.',
  ],
};
