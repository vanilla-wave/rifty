---
area: net
status: draft
title: node:sqlite OPFS durable persistence (vs in-memory-first sql.js)
created: 2026-06-08
why: Every DatabaseSync is a fresh in-memory db regardless of path; no cross-reload durability
user_story: As a dev opening `new DatabaseSync('./app.db')`, I want my writes to survive a page reload, but today every `DatabaseSync` is a fresh in-memory sql.js handle regardless of `#filename` — no OPFS backing, so data vanishes on reload.
sources: [ADR-0065 D2]
code: [packages/net/src/sqlite/database-sync.ts:107]
---
## Context
ADR-0065 ships the `node:sqlite` `DatabaseSync` shim over sql.js, in-memory first cut. `open()` constructs a fresh sql.js in-memory handle regardless of `#filename` — no WAL file, no cross-reload durability. opencode boots via `OPENCODE_DB=:memory:`, which this matches exactly, so it is unblocking-but-incomplete. TODO(backlog: net/sqlite-opfs-persistence) marker at the `:memory:`/in-memory backing seam (database-sync.ts:107).

## Verified need (2026-12-09)
Real pnpm 11.5.2 as a guest (`/home/user/rifty-npm-pnpm-research/real-pnpm-in-rifty.md` W14): its store index
`store/v11/index.db` is a `DatabaseSync` on a path, opened by the main thread and by each pool Worker. In
rifty it is never written, not shared between the main thread and the Workers, and gone at the next run, so
every run re-hashes/re-verifies the store. Program `probe/sqlite-file.mjs` (open a path, create a table,
insert, open a second connection on the same path): Node v24.16.0 `exists after write true true`,
`second connection rows 1`, `exists after close true`, `reopen rows 1`; rifty (in-process, `kind: 'sqlite'`,
2026-12-09) no file on the path and the second connection throws `no such table: t`. compat process.md
`node:sqlite` row states it (⚠️). What this need adds to the options: one database shared by several
connections across Workers (locking), not only cross-reload durability.

## Options / Next
Option A (chosen, in-memory now): keep sql.js in-memory; export-to-VFS/OPFS deferred. Option B: adopt `@sqlite.org/sqlite-wasm` + OPFS `SyncAccessHandle` up front — a NEW external dep with its own COI/SAB analysis. Next (gated): durable persistence only when a verified cross-reload-durability need appears; then write the superseding ADR + its own dep ADR, replace the backing site at this marker.

## Reversibility
IRREVERSIBLE when triggered (adopting `@sqlite.org/sqlite-wasm` = new external dependency, checklist rule 2). Currently a gated REVERSIBLE deferral recorded here; the dep is gated here, not adopted.
