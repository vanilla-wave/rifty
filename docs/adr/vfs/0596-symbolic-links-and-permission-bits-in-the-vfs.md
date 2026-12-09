# ADR 0596: Symbolic links and permission bits in the VFS

Status: Accepted
Date: 2026-12

> TL;DR: VFS nodes carry Linux permission bits and symbolic links; stores keep links and never follow one (they answer `ELINK`), one namespace view per realm follows them as Linux does; modes are carried, not enforced; the module loader keys a module by its real path.

## Context

ADR-0050 fixed `node:fs` for a link-free VFS. Real trees need links: npm writes
`node_modules/.bin/<name> -> ../<pkg>/<bin>`, pnpm builds `node_modules` from
directory links into `.pnpm/`, tools call `lstat`/`readlink`/`realpath`/`chmod`
and read `stat.mode` (x bit, `0o600` key files, write-file-atomic). A copy in
place of a link changes `__filename`, module identity and what a write touches.
An absolute target is read in the namespace of the realm that follows it: a
Workbench guest sees `/home/project`, `/tmp`, `/home/rifty` (ADR-0531) over an
owner tree at another path.

## Decision

1. **Node kinds.** A store holds files, directories and links. Each file and
   directory has `mode & 0o7777`; a link has its target string verbatim (any
   text but empty or NUL, dangling allowed). `FsStat`/`VfsDirent` report
   `isSymbolicLink`; `lstat` describes the link itself.
2. **Stores never follow.** A store call that meets a link where a walk must
   follow it throws `VfsError('ELINK', <link path>)`. `LinkResolvingFsSync`
   (`linkView`) is the one follower: it reads the link, splices the target into
   the path and runs the call again — at most 40 links (Linux `MAXSYMLINKS`),
   then `ELOOP`. A `..` after a name is physical (the parent of what the name
   resolved to); a link-free path costs no extra store call, a `..` one `lstat`
   per `..`. `setSyncMirror` installs the view over each realm's store, so an
   absolute target resolves in that realm's namespace.
3. **Modes as Linux.** Process umask 0o022; new file 0o644, new dir 0o755;
   `mode` arguments (`open`, `writeFile`, `mkdir`, streams) masked by the
   umask; `chmod`/`fchmod` set bits, `lchmod` absent as on Linux; `stat.mode`
   carries the type bits. Rename, copy, persistence and reload keep the bits.
   **Carried, not enforced:** no `EACCES` from the bits, `X_OK` answers from the
   owner bits — enforcement is `docs/backlog/vfs/mode-enforcement.md`.
4. **Loader.** A module is its real path (no `--preserve-symlinks`): id, cache
   key, `__filename`, `import.meta.url` and its dependency lookup base, CJS and
   ESM alike. One read returns the bytes and the real path.
5. **Every reader, writer and serializer of a tree** carries links and modes or
   refuses by name (`NotImplementedError('<area>.<op>')`); a refusal is allowed
   only on a secondary function — opening, rendering, toolchain start, reload
   and export carry links. Persisted formats bump their version and keep
   reading the old one with the defaults 0o644/0o755 (OPFS replica `mode:null`,
   isolate snapshot/template/layer v2 — ADR-0567 note, workspace and
   playground archives v2 written only when a link or a non-default mode exists).
6. **Not built:** hard links (`fs.link` stays `NotImplementedError`); the
   per-file OPFS layout (`files`) keeps modes in memory only and refuses
   `symlink` (`opfs.files.symlink`) — the replica layout persists both.
7. **npm-client** places what it placed before (`.bin` launcher shims, tar links
   dropped as pacote does); it now leaves npm's modes: tar modes through
   pacote's formula, each linked bin and its shim 0o755.

## Alternatives

- **Links as copies / launcher files** — breaks identity, writes and pnpm
  layouts; refused (Fidelity).
- **Stores follow links themselves** — a store does not know the realm's
  namespace (guest mounts), and each of memory, OPFS, layered, RPC stores would
  carry its own walk; one view is one walk.
- **Enforce the bits now** — breaks pre-change trees read as 644, npm-client's
  shims written without x before this change, isomorphic-git after `chmod 0o444`;
  carried first, enforcement as its own item.

## Consequences

- Corrects ADR-0050 (D1–D3) and ADR-0567 §1 (format v2); notes there.
- The async `Vfs` gains `chmod`; its per-file OPFS form refuses it
  (`opfs.vfs.chmod`, the sync surface keeps modes there).
- Each consumer's carry-or-refuse is listed in the body of the PR that added
  this ADR; each refusal left has a backlog item naming it.
