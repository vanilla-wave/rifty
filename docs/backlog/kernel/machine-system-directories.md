---
area: kernel
status: draft
title: The machine's directories are entries of the view the walk reads; then `spawn`/`execFile` lookup stands on the walk with no path code of its own
created: 2026-12-10
why: "`spawn`/`execFile` of a path with `..` (`dir/../prog` after a link, `/usr/bin/../bin/sh`, `/usr/lib/../bin/sh`) cuts the `..` by name: Linux walks it. The lookup cannot take the vfs walk (PR #757) because this machine's program directories (`/bin`, `/usr/bin`, `/usr/local/bin`) and the FHS directories above or beside them are no entries the view holds"
sources: [PR-757, ADR-0595, ADR-0596]
code: [packages/shell/src/child-commands.ts, packages/vfs/src/links.ts, packages/vfs/src/path.ts]
---

## Context

Linux's `execve` walks the program's path as every syscall does (path_resolution(7)): a `..` after
a link physical, a final link followed, a slashed non-directory `ENOTDIR`, 40 links then `ELOOP`.
rifty's `spawn`/`execFile` lookup (`packages/shell/src/child-commands.ts`, ADR-0595) normalizes the
string lexically (`normalizePath`: a `..` cut by name) and then stats it. It cannot take the vfs
walk (`askedPath` + the link view, PR #757) as `node:fs` does: this machine's programs (`sh`, `node`,
`ps`, `kill`) live in `/bin`, `/usr/bin`, `/usr/local/bin`, which have no entry in the store, and
the FHS directories (`/usr`, `/usr/lib`, `/etc`, `/opt`, `/tmp`) are absent too — a guest's own
`fs.statSync('/usr/lib' | '/etc' | '/usr' | '/bin')` is `ENOENT`, in-process and in a child
(measured 2026-12-10). A walk over that view meets `ENOENT` at `/usr` where Linux finds `sh`.

### The unit

1. The machine presents its directories as entries of the view the walk reads: the program dirs
   (`/bin`, `/usr/bin`, `/usr/local/bin` and `/usr`, `/usr/local`), and which FHS directories beside
   them (`/usr/lib`, `/etc`, `/opt`, `/tmp` …); whether `/bin` is a link to `usr/bin` (usrmerge, as
   the Linux oracle) or a directory. A decision of the machine model, not of the walk.
2. Then the lookup stands on the walk (`askedPath` + `lookup(asked, follow)` of
   `vfs/one-path-walk-for-consumers`), with no path code of its own: one walk, one hop budget, the
   walk's errors thrown as Node's `spawn <code>` (errno, `syscall: 'spawn'`) at the call.

Kill condition: the machine presents its directories and the lookup has no `normalizePath`.

### Table before code: `child_process/exec-lookup-matrix`

Generated, against live Node 24.16.0 on Linux, `execFile` and `spawn`, each cell on a fresh tree
(`<root>` the cwd; `<up>` as many `/..` as `<root>` has names):

- prefix before the `..`: a machine program dir (in the store / not) · a store directory · a link
  (to a directory / a file / missing / a loop) · an absent name · a file;
- the `..` itself: one, a chain, past `/`, after `.`/`//`;
- target after it: a machine program (`sh`, node's path) · a store file (`#!` node / `#!/bin/sh` /
  absent interpreter) · a store directory · nothing; slashed or not.

Cells measured in PR #757 rounds 1–3 (Node; main = this lookup's answer, unchanged):

| Cell | Node | main |
|---|---|---|
| `dir/../prog`, `./dir/../prog`, `<root>/dir/../prog` (`dir → deep/sub`; `deep/prog` `#!…node`, `prog` an absent interpreter) | runs (`top`: node loads the path as written) | `ENOENT` — declared, `child_process/exec-file-path-dotdot-declared.test.ts` (6 cells) |
| `/usr/bin/../bin/sh`, `/bin/../bin/sh`, `/bin/./sh`, `/bin//sh` | runs | runs |
| `/tmp/../usr/bin/../bin/sh` | runs | runs |
| `<root>/deep/..<up>/usr/bin/../bin/sh`, `<root>/L/../..<up>/usr/bin/../bin/sh` (`L → deep/sub`) | runs | runs |
| `<root>/L/..<up>/usr/bin/../bin/sh` (lands in `deep`, not `/`) | `ENOENT` | runs |
| `/nonexistent/../bin/sh` | `ENOENT` | runs |
| `/usr/lib/../bin/sh`, `/etc/../bin/sh` | runs (Linux has them) | runs |
| `/bin/../usr/bin/sh` (Linux: `/bin → usr/bin`) | `ENOENT` | runs |
| `<root>(/M/..)×38<up>/bin/sh` (`M → d`) | runs | runs |
| `<root>(/M/..)×41<up>/bin/sh` | throws `spawn ELOOP` (−40) | started `sh` (its refusal) |
| `LOOP1/x` (`LOOP1 ↔ LOOP2`) | throws `spawn ELOOP` | throws the walk's `VfsError` `ELOOP` (no errno/syscall) |
| `plain/x`, `plain/../prog`, `FL/../prog` (`plain` a file, `FL → plain`) | throws `spawn ENOTDIR` (−20) | `plain/x` `'error'` `ENOENT`; the others started `prog` |
| `/usr/bin/../..<root>/deep`, `/usr/local/bin/../../..<root>/deep` (a store directory) | `'error'` `EACCES` | `EACCES` |
| `/usr/bin/../..<root>/deep/sub/../nope` | `ENOENT` | `ENOENT` |
| `/bin/sh/`, `/bin/sh/../sh`, `<node>/`, `./shlink/` (`shlink → /bin/sh`) | throws `ENOTDIR` | `/bin/sh/` runs; the others `ENOENT` |
| `./shlink`, `./nodelink` (→ node's path) | runs | `ENOENT` (the link's own name) |
| `./prog/`, `./pls` (`pls → prog/`), `./prog/..` | throws `ENOTDIR` | a run / `EACCES` |

### Not to build in the consumer

PR #757 round 2–3 built this in `child-commands.ts` and took it out (a consumer walking `..` itself,
with its own directory list and its own share of the hop budget — the class the walk exists to
remove): three regressions in two rounds, each on an axis above.

```ts
const MACHINE_DIRS = new Set(['/bin', '/usr', '/usr/bin', '/usr/local', '/usr/local/bin']);
function machineDotDots(view, entry, walk) {   // each leading `..`: after a held dir (a link:
  for (const part of entry.split('/')) {        // where it lands) or an unheld MACHINE_DIR, pop;
    ...                                          // from the first other `..`, the rest verbatim
    const dir = directoryOf(view, `/${kept.join('/')}`, walk); // lstat; a link: canonical(…, walk)
  }
}
// lookup: physical stat first; on ENOENT, stat the machine-collapsed path.
```

Owner: kernel (machine image), then shell (`child-commands.ts`). Trigger: a program or script naming
such a path. Compat: ⚠️ `docs/public/compat/process.md` row «Commands other than `node`».

Dedup (2026-12-10): «system dir», «/etc», «FHS», «machine», «execFile ..» in titles, `code:` and
traps: none; `vfs/one-path-walk-for-consumers` points here for the lookup.

## Challenge

challenge: 2026-12-10 — none (finding capture; README §Challenge)
