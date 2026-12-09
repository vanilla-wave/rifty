# Compatibility matrix — WASI preview1

Status of `wasi_snapshot_preview1` import surface in `@riftydev/runtime-wasi`.

Every canonical preview1 syscall is **present** as a function in the imports
table — even when not implemented — so `WebAssembly.instantiate` never fails
with a `LinkError` for a real toolchain (`esbuild.wasm`, `tsc.wasm`,
`swc.wasm`). Unsupported calls return `E_NOSYS` (52). The link-surface
guarantee is enforced by `packages/runtime-wasi/src/syscalls/wasi-link.test.ts`.

Legend: ✅ implemented and tested · ⚠️ partial / known caveat / exact-version ceiling · ❌ not
implemented — call returns `E_NOSYS` and behaviour is documented.

| Syscall | Status | Notes |
|---|---|---|
| `args_get` | ✅ | Reads from `WasiOptions.args` |
| `args_sizes_get` | ✅ | |
| `environ_get` | ✅ | Reads from `WasiOptions.env` |
| `environ_sizes_get` | ✅ | |
| `clock_res_get` | ⚠️ | Reports 1 µs for `REALTIME` / `MONOTONIC`; CPU-time clocks → `E_INVAL` |
| `clock_time_get` | ⚠️ | `REALTIME` ← `Date.now()`, `MONOTONIC` ← `performance.now()`; CPU-time clocks → `E_INVAL` (no honest equivalent in browser/Node) |
| `fd_advise` | ⚠️ | Returns `E_SUCCESS` (advisory hint; honest no-op) |
| `fd_allocate` | ❌ | `E_NOSYS` — meaningless for in-memory backend |
| `fd_close` | ✅ | stdio (fd ≤ 2) is a no-op; file/dir fds are removed |
| `fd_datasync` | ⚠️ | Returns `E_SUCCESS` — in-memory writes are immediately durable |
| `fd_fdstat_get` | ✅ | Reports filetype, fdflags, rights bag for files/dirs/stdio |
| `fd_fdstat_set_flags` | ✅ | Mutates fd's `fdflags` field |
| `fd_fdstat_set_rights` | ❌ | `E_NOSYS` — per-fd rights downgrade not modelled |
| `fd_filestat_get` | ✅ | Routes to `syncMirror().statSync` for fd's path; reports size + mtime (atime/ctime = 0) |
| `fd_filestat_set_size` | ✅ | Enforces `RIGHTS_FD_FILESTAT_SET_SIZE` (`E_NOTCAPABLE` if absent); resizes fd data locally; shrink/grow zero-fills and writes through to `syncMirror()` when the fd has a path. Invalid/unsafe sizes → `E_INVAL` |
| `fd_filestat_set_times` | ❌ | `E_NOSYS` — atime/mtime mutation pending (see Q-2026-05-25-touch-utimes) |
| `fd_pread` | ✅ | Positional read from fd data; leaves cursor unchanged and enforces `RIGHTS_FD_READ` + `RIGHTS_FD_SEEK` per preview1 (`E_NOTCAPABLE` if absent). Invalid/unsafe offsets → `E_INVAL`; out-of-memory iovecs → `E_FAULT` |
| `fd_prestat_get` | ✅ | Reports preopen type + name length |
| `fd_prestat_dir_name` | ✅ | Copies preopen name into guest memory |
| `fd_pwrite` | ✅ | Positional write into fd data; leaves cursor unchanged, zero-fills gaps, enforces `RIGHTS_FD_WRITE` + `RIGHTS_FD_SEEK` per preview1 (`E_NOTCAPABLE` if absent), writes through to `syncMirror()` when the fd has a path. Invalid/unsafe offsets → `E_INVAL`; out-of-memory iovecs → `E_FAULT` |
| `fd_read` | ✅ | Reads from fd's in-memory data buffer and enforces `RIGHTS_FD_READ` (`E_NOTCAPABLE` if absent); stdin (fd 0) pulls from `WasiOptions.stdio.read` or the `stdin` callback, with a residual buffer for chunked delivery, EOF on an empty chunk / `null` (ADR-0049 — esbuild's `transform` surface feeds source over stdin). Pulls once, only while nothing is read yet, asking for all iovecs' capacity: a multi-iovec read fills them from what is available, as POSIX `readv`; a source errno reaches the guest |
| `fd_readdir` | ✅ | Enumerates VFS dir entries with a real `d_type` (ADR-0041; 7 for a link, ADR-0596) in 24-byte dirents, the last one cut at the buffer's end. Returns `E_NOTDIR` (not `E_BADF`) on a valid non-directory fd so Go/WASIp1 guests (esbuild) treat it as "file, read it as one" rather than a hard error (ADR-0049). Cookie semantics per preview1 — each entry emits `d_next = index + 1`, the call skips entries with `index < cookie`, so paginating guests get every entry exactly once. Stable ordering assumes the backend's `readdirSync` is deterministic for a fixed tree (MemoryFsSync + OpfsFsSync satisfy this) |
| `fd_renumber` | ✅ | Moves fd entry to a new id |
| `fd_seek` | ✅ | All three `whence` modes; enforces `RIGHTS_FD_SEEK` (`E_NOTCAPABLE` if absent); negative results or unsafe offsets → `E_INVAL` |
| `fd_sync` | ⚠️ | `E_SUCCESS` — in-memory writes are immediately visible |
| `fd_tell` | ✅ | Returns current cursor |
| `fd_write` | ⚠️ | Writes through cursor, honors `FDFLAGS_APPEND`, and writes through `syncMirror()` for file fds. Stdio: bytes (a copy) to `WasiOptions.stdio.write` — `node:wasi` and its rows below; a sink errno reaches the guest (after a written iovec: the count written, as POSIX `writev`). Caveat: the `stdout`/`stderr` text callbacks (`runWasi`, the kernel WASI runner) get each iovec decoded alone — a BOM per write dropped, invalid bytes → U+FFFD, a split code point broken (backlog `runtime-wasi/wasi-guest-bytes-decode`). Enforces `RIGHTS_FD_WRITE` — returns `E_NOTCAPABLE` if absent (preview1 errno for rights violations). Directory fds → `E_ISDIR`, stdin → `E_BADF` (was: silent fake success). |
| `path_create_directory` | ✅ | Non-recursive; `EEXIST` mapped from VFS |
| `path_filestat_get` | ✅ | Filetype (7 for a link unless `SYMLINK_FOLLOW`), `nlink`, size, `mtim` at their preview1 offsets; atime/ctime = 0 |
| `path_filestat_set_times` | ❌ | `E_NOSYS` |
| `path_link` | ❌ | `E_NOSYS` — the VFS has no hard links (ADR-0596; `backlog/runtime-wasi/vfs-symlinks`) |
| `path_open` | ⚠️ | Honours `oflags` (CREAT/EXCL/TRUNC/DIRECTORY) + `fs_rights_base` (zero = spec default-permissive; non-zero is stored and enforced by fd read/write/resize calls). Opens directories: a directory target (or `O_DIRECTORY`) yields a `dir` fd with rights clamped to the parent's inheriting set (ADR-0049 — esbuild opens its cwd via `path_open(".")`). Base fd `AT_FDCWD` (`-1`) resolves to the cwd preopen. `fs_rights_inheriting` is intersected with the parent dir fd's inheriting set (downgrade-only handoff). Links as Node's `node:wasi` (uvwasi; see *Links and the preopen boundary* below): with `SYMLINK_FOLLOW` a final link is followed by the call (absolute or leaving target `ENOTCAPABLE`, 32 links `ELOOP`), without it open(2) follows it; `O_CREAT\|O_EXCL` on a link `EEXIST`, `O_CREAT` through a dangling one creates its target. On an existing directory (a link to one included) `O_CREAT` or `O_TRUNC` is `EISDIR`, `O_CREAT\|O_EXCL` `EEXIST`; `O_CREAT\|O_DIRECTORY` `EINVAL` (Linux ≥ 6.4). A directory fd keeps its path as written: a link in it re-pointed later moves what the fd names. |
| `path_readlink` | ✅ | The target as written; `ENOBUFS` when it fills `buf_len` (uvwasi keeps a byte for NUL; ADR-0596) |
| `path_remove_directory` | ✅ | `ENOTEMPTY` for non-empty dirs |
| `path_rename` | ✅ | A rename (directories and links move, a link is renamed, not followed); same-dir or cross-preopen |
| `path_symlink` | ⚠️ | Creates a link (ADR-0596). As uvwasi: an absolute target `EPERM`, an empty one `EINVAL`, one climbing above its own start read alone (`../x`, `d/../..`) `ENOTCAPABLE` wherever the link lands |
| `path_unlink_file` | ✅ | `EISDIR` for directories; `ENOENT` for missing |
| `poll_oneoff` | ❌ | `E_NOSYS` — no in-browser equivalent for fd polling |
| `proc_exit` | ✅ | Throws `WasiExit`; `runWasi` surfaces the code |
| `proc_raise` | ❌ | `E_NOSYS` — no signal infrastructure |
| `random_get` | ✅ | `crypto.getRandomValues` (browser + Node ≥ 19) |
| `sched_yield` | ⚠️ | `E_SUCCESS` — JS has no preemptive scheduler to yield to |
| `sock_accept` | ❌ | `E_NOSYS` — no BSD sockets in browser |
| `sock_recv` | ❌ | `E_NOSYS` |
| `sock_send` | ❌ | `E_NOSYS` |
| `sock_shutdown` | ❌ | `E_NOSYS` |

## Summary

- **Implemented (✅):** 26 — `args_*` (2), `environ_*` (2), `fd_close`, `fd_fdstat_get`, `fd_fdstat_set_flags`, `fd_filestat_get`, `fd_filestat_set_size`, `fd_pread`, `fd_prestat_*` (2), `fd_pwrite`, `fd_read`, `fd_readdir`, `fd_renumber`, `fd_seek`, `fd_tell`, `path_create_directory`, `path_filestat_get`, `path_readlink`, `path_remove_directory`, `path_rename`, `path_unlink_file`, `proc_exit`, `random_get`.
- **Partial / no-op (⚠️):** 9 — `clock_res_get`, `clock_time_get`, `fd_advise`, `fd_datasync`, `fd_sync`, `fd_write`, `path_open`, `path_symlink`, `sched_yield`.
- **Not implemented — honest `E_NOSYS` (❌):** 11 — `fd_allocate`, `fd_fdstat_set_rights`, `fd_filestat_set_times`, `path_filestat_set_times`, `path_link`, `poll_oneoff`, `proc_raise`, `sock_*` (4).

## Notes

- The `wasi-link.test.ts` smoke test asserts every name above is a function
  in the `wasi_snapshot_preview1` namespace. New WASI revisions add syscalls;
  the test list must be kept in sync.
- `syncMirror()` is shared with `@riftydev/runtime-js`'s `node:fs` layer per
  ADR-0014, so files written via `fs.writeFileSync` are visible to WASI
  guests and vice versa.
- Symbolic links are VFS nodes (ADR-0596); hard links are not (`path_link`
  stays `E_NOSYS`).
- `node:wasi` `new WASI({ version })` supports `'preview1'` only.
  `'unstable'` (snapshot0 / `wasi_unstable`) is a Node-valid value rifty does
  NOT implement — it loud-throws `NotImplementedError` rather than flatten to
  preview1 under the wrong namespace (backlog
  `runtime-wasi/wasi-unstable-version-support`).

## Links and the preopen boundary

Oracle: Node 24's `node:wasi` (uvwasi) on Linux; `path-uvwasi.test.ts` runs each
row against it live. One behaviour for `node:wasi` and `runWasi` (shared syscalls).

- A path is collapsed lexically first: `..` after a link climbs the link's
  *name*, not its target (`deep/..` is the base even when `deep -> d/sub`). A
  `node:fs` guest on the same tree takes `..` physically (Linux): the two see
  the same tree differently here, as on Node.
- The boundary is lexical, plus the final links the call follows itself
  (`SYMLINK_FOLLOW`): `..` above the base fd's directory, an absolute path, and
  such a link's absolute or leaving target are `ENOTCAPABLE`. A link before the
  final name, and a final link `path_open` leaves to open(2) (no
  `SYMLINK_FOLLOW`), are walked unchecked — leaving the preopen included. Not a
  sandbox, as Node documents for `node:wasi`: what bounds a guest is its realm's
  namespace (a Workbench guest's mounts, ADR-0531), the one its `node:fs` walks
  (`packages/workbench/src/workers/wasi-guest-links-reach.test.ts`).
- Without `SYMLINK_FOLLOW`, `path_open` on a final link opens what it names
  (open(2), no `O_NOFOLLOW`); with it, the call's own walk — the same tree, a
  different answer from a `node:fs` `open` when the target leaves the base.

## `node:wasi` stdio options

Node's `stdin`/`stdout`/`stderr` are host fd numbers (default 0/1/2). Parity:
`tools/node-parity-runner/cases/wasi/`.

| Behaviour | Status | Notes |
|---|---|---|
| Default options: guest fd 0/1/2 ↔ the process's stdin/stdout/stderr | ✅ | Bytes, synchronous, as `fs.readSync(0)` / `fs.writeSync(1/2)` in the WASI's realm: a BOM per write, invalid bytes and a split code point reach the process unchanged |
| `stdin`/`stdout`/`stderr` = 0, 1 or 2, cross-routed too (`stdout: 2`) | ✅ | |
| Option validation | ✅ | Not an int32 number → `ERR_INVALID_ARG_TYPE`; non-integer / outside 0…2147483647 → `ERR_OUT_OF_RANGE` |
| Host fd > 2 (e.g. `stdout: fs.openSync(…)`) | ❌ | `NotImplementedError('wasi.WASI.options.<name>')` at construction; Node writes to that fd (backlog `runtime-wasi/node-wasi-stdio-fd-routing`) |
| A stdio fd mapped to the other end (`stdin: 1`, `stdout: 0`) | ⚠️ | Guest gets `EBADF` (rifty's stdin is read-only, stdout/stderr write-only); Node follows the host fd — a socketpair reads/writes both ways, a pipe gives `EBADF` |
| Guest stdin read in a process without synchronous stdin (isolate `exec`, SDK `run`, a no-COI or same-realm child) | ⚠️ | EOF. Right where the process has no stdin — isolate and SDK take none, a child spawned with stdin `'ignore'` (Node: `/dev/null` or an empty pipe, EOF; isolate-host corpus row `wasi-guest-stdio-no-stdin`, parity `wasi/same-realm-child-stdin`). Wrong where a no-COI or same-realm child's parent writes `child.stdin`: that stdin arrives only asynchronously, the realm cannot tell it from none, and the guest does not see it (Node reads it; backlog `runtime-js/process-stdin-no-input-never-ends`). `fs.readSync(0)` there stays `NotImplementedError('fs.readSync.stdin')` / `('fs.stdin')`. A COI child (kernel pull stdin) reads its bytes, then EOF; stdin `'ignore'`: EOF at once |
| WASI inside a `worker_threads` thread | ⚠️ | Guest fd 1/2 reach the process's stdout/stderr through the thread's own streams, so a `Worker` built with `stdout: true` / `stderr: true` captures them; Node writes them to the host fd, past the capture (backlog `runtime-js/worker-thread-fd-writes-bypass-capture`) |
| `ExperimentalWarning` on `require('node:wasi')` | ❌ | Not emitted (backlog `runtime-js/wasi-experimental-warning`) |
