# ADR 0589: Byte stdio option for WASI guests

Status: Accepted
Date: 2026-12

> TL;DR: `WasiOptions.stdio` — an additive byte channel (`write(fd, bytes) → errno`, `read(length) → bytes | errno`) replacing the text callbacks when given; `node:wasi` routes guest fd 0/1/2 to the process's fds through it. The `stdout`/`stderr`/`stdin` callbacks keep their contract.

## Context

`node:wasi` writes guest stdio to host fds as bytes, synchronously (uvwasi). rifty's runner only had
`stdout`/`stderr: (chunk: string) => void` (each iovec decoded alone: lossy) and `stdin: () =>
Uint8Array | null`, so `node:wasi` buffered default output internally and threw on Node's fd-number
options (`docs/backlog/runtime-wasi/node-wasi-stdio-fd-routing.md`). A process fd can fail (`EBADF`)
where Node hands the guest an errno, and a blocking stdin must not be pulled again once bytes are in
hand. Changing the string callbacks to bytes would break public `Wasi`/`runWasi` callers.

## Decision

- Additive `WasiOptions.stdio: WasiStdio`; the runner's internal ctx carries only `WasiStdio`, the
  text callbacks are adapted to it (unchanged decode for their callers).
- `write(fd: 1 | 2, bytes)` gets a copy of guest memory (reused buffers, shared memory) and returns
  a WASI errno; a failing later iovec returns the count already written (POSIX `writev`).
- `read(length)` may return more than `length` (kept as residual), empty = EOF, or an errno;
  `fd_read` pulls once, only while nothing is read yet, for all iovecs' capacity (POSIX `readv`).
- `node:wasi` maps its fd options onto it via `fs.readSync`/`fs.writeSync` on fds 0-2 of the
  WASI's realm; fs `EBADF` → guest errno 8; a process without synchronous stdin (`fs.readSync`'s
  `fs.readSync.stdin`/`fs.stdin` gaps) → guest EOF, as before (Node's answer when there is no stdin;
  async-only stdin unseen: backlog `runtime-js/process-stdin-no-input-never-ends`); any other throw stays loud.

## Consequences

- `node:wasi` guest stdio is byte-exact and reaches the process (thread realms too).
- The kernel WASI runner (`worker-entry`) and `runWasi` still use the lossy text callbacks:
  `runtime-wasi/wasi-guest-bytes-decode` now has a carrier to move to.
- Host fds > 2 stay a loud gap: rifty's guest fd table models 0/1/2 as stdio streams only.
