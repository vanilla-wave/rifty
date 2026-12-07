---
area: runtime-wasi
status: draft
title: node:wasi stdio options name only fds 0-2; Node routes any open host fd
created: 2026-11-17
why: Node's `stdout: fs.openSync('out.txt', 'w')` writes guest fd 1 into the file at the fd's position; rifty throws NotImplementedError('wasi.WASI.options.stdout') for any host fd above 2
sources: [docs/public/compat/wasi.md, docs/adr/runtime-wasi/0589-byte-stdio-option-for-wasi-guests.md]
code: [packages/runtime-js/src/builtins/wasi.ts, packages/runtime-wasi/src/wasi.ts]
---

## Context

Fds 0-2 (default and cross-routed) route as bytes to the process's fds since ADR-0589
(parity `tools/node-parity-runner/cases/wasi/`). Residue, probed 2026-12-07, Node v24.16.0,
hand-built guest `fd_write(1, "guest\n")` (`cases/wasi/guest.ts`):
- `fd = fs.openSync('o.txt','w'); fs.writeSync(fd,'pre:'); new WASI({version:'preview1', stdout: fd})`,
  start, `fs.writeSync(fd,'post\n')` → file `pre:guest\npost\n`, errno 0. rifty:
  `NotImplementedError('wasi.WASI.options.stdout')` at construction (`builtins/wasi.ts` `stdioFd`).
- `stdout: 99` (not open) → Node throws `Error` `code: 'UVWASI_EBADF'`, message
  `UVWASI_EBADF, uvwasi_init`; rifty: the same NotImplementedError.
- Writing through `fs.writeSync(fd)` alone is not enough: guest fd 1 is a `stdout` entry in
  rifty's fd table (`fd_seek` → `E_BADF`, `fd_fdstat_get` filetype unknown), while uvwasi's fd 1
  over a host file is that file (not probed: guest `fd_seek`/`fd_fdstat_get` on it).

Fault: corrupt-input (host fd option) at the builtin → runner seam.

## Question

Model a host file fd behind guest fd 0/1/2 (seek, fdstat, rights over the fs fd record), or keep
the loud throw with Node's `UVWASI_EBADF` for a closed fd? Trigger: a claimed `node:wasi` guest
that passes a file fd.
