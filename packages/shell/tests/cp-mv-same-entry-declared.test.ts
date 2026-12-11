/**
 * Same-entry and into-subtree semantics for `cp` and `mv`, against live GNU bash 5.2 / coreutils
 * 9.4 (`LC_ALL=C`, each cell in a fresh temp dir): exit status, stdout, stderr, and the tree
 * afterwards (link targets, file contents, permission modes). Cells rifty answers otherwise are
 * declared with rifty's row and the owning backlog item: pinned both ways, a fix reds its row.
 *
 *   /t/d[750]/  d/a[644]="da"  d/lf@../f  d/sub[755]/  d/sub/x[644]="x"
 *   /t/dangling@nope  /t/f[640]="f"  /t/g[644]="g"  /t/l@f  /t/l2@f  /t/l3@l
 *   /t/ld@d  /t/loop@loop  /t/lsub@d/sub  /t/p@.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VfsMutationIntent } from '@riftydev/vfs';
import { MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const CELLS = [
  // File onto itself
  'cp f f',
  'cp f ./f',
  'cp f ../t/f',
  'cp f d/../f',
  'cp f p/f',
  'cp f .',
  'cp -r f f',
  'cp -R f f',
  'cp -n f f',
  'cp -p f f',
  'cp -v f f',
  'cp -- f f',
  'cp -f f f',
  'cp -a f f',
  'cp -T f f',
  'cp f f/',
  'cp f/ f',
  'cp d/a ld/a',
  'cp -r d/a ld/a',
  'cp -p d/a ld/a',

  // File onto symlink to it and reverse (including multi-hop chain l3 -> l -> f)
  'cp l f',
  'cp f l',
  'cp -n l f',
  'cp -n f l',
  'cp -p l f',
  'cp -p f l',
  'cp -v l f',
  'cp -v f l',
  'cp -r l f',
  'cp -r f l',
  'cp -rn l f',
  'cp -rn f l',
  'cp -rp l f',
  'cp -rp f l',
  'cp -r l3 f',
  'cp -r f l3',
  'cp -f l f',
  'cp -f f l',
  'cp -a l f',
  'cp -a f l',
  'cp -T l f',
  'cp -T f l',

  // Two symlinks to one file
  'cp l l2',
  'cp -n l l2',
  'cp -p l l2',
  'cp -r l l2',
  'cp -rn l l2',
  'cp -rp l l2',
  'cp -v l l2',
  'cp -rv l l2',
  'mv l l2',
  'mv -n l l2',
  'mv -v l l2',

  // Symlink onto itself (direct, relative, .., symlinked parent, into .)
  'cp l l',
  'cp l ./l',
  'cp l ../t/l',
  'cp l p/l',
  'cp l .',
  'cp -r l l',
  'cp -R l l',
  'cp -r l ./l',
  'cp -r l ../t/l',
  'cp -r l p/l',
  'cp -rv l p/l',
  'cp -r p/l p/l',
  'cp -r l .',
  'cp -rn l l',
  'cp -rn l .',
  'cp -rp l l',
  'cp -rp l .',
  'cp -rv l l',
  'cp -rv l .',
  'cp -r -- l l',
  'cp -f l l',
  'cp -a l l',
  'cp -T l l',
  'cp -r d/lf ld/lf',
  'cp -r d/lf ld',
  'cp -r d/lf ld/',
  'cp -r ld/lf d',
  'cp -r ld/lf ld',
  'cp -r l p',
  'cp -r l p/',
  'cp -r p/l .',
  'cp -r p/l l',
  'cp -r p/l p',
  'cp -r d/lf p/ld',
  'cp -r ld/lf p/ld',
  'cp -r d/lf p/d/lf',
  'cp -r ld/lf p/ld/lf',
  'cp -r d/lf p/ld/lf',
  'cp -r ld/lf p/d/lf',
  'cp -r p/l p/p/l',
  'cp -r l p/p/l',
  'cp -r p/l p/p',

  // Dangling symlink and symlink loop
  'cp dangling dangling',
  'cp dangling .',
  'cp -r dangling dangling',
  'cp -R dangling dangling',
  'cp -r dangling ./dangling',
  'cp -r dangling p/dangling',
  'cp -r dangling .',
  'cp -rn dangling dangling',
  'cp -rn l dangling',
  'cp -n f dangling',
  'cp -rn f dangling',
  'cp -rp dangling dangling',
  'cp -rv dangling dangling',
  'mv dangling dangling',
  'mv dangling ./dangling',
  'mv dangling .',
  'mv -n dangling dangling',
  'mv -n f dangling',
  'mv -v dangling dangling',
  'cp -r loop loop',
  'mv loop loop',
  'cp -r loop f',
  'mv loop f',

  // Directory onto itself
  'cp d d',
  'cp -r d d',
  'cp -R d d',
  'cp -r d d/',
  'cp -r d .',
  'cp -r d ./d',
  'cp -r d ../t/d',
  'cp -r d p/d',
  'cp -r . .',
  'cp -r d/. d',
  'cp -r d/. d/.',
  'cp -rn d d',
  'cp -rn d .',
  'cp -rp d d',
  'cp -rp d .',
  'cp -rv d d',
  'cp -r -- d d',
  'cp -r d ld',
  'cp -r ld d',
  'cp -r ld .',
  'cp -r ld ld',
  'cp -a d d',
  'cp -r -T d d',
  'cp -r d/ d',

  // Directory into its own subtree (direct and through symlink to subtree)
  'cp -r d d/sub',
  'cp -R d d/sub',
  'cp -r d d/sub/new',
  'cp -rn d d/sub',
  'cp -rp d d/sub',
  'cp -rv d d/sub',
  'cp -r d lsub',
  'cp -r d lsub/new',
  'cp -r ld d/sub',
  'cp -r ld lsub',
  'cp -r d/ d/sub',
  'cp -r . d',
  'cp -r . d/new',
  'cp -r d/sub/.. d/sub',
  'mv d d/sub',
  'mv d d/sub/new',
  'mv -n d d/sub',
  'mv -v d d/sub',
  'mv d lsub',
  'mv d lsub/new',
  'mv ld d/sub',
  'mv ld lsub',
  'mv -T d d/sub',

  // mv same entry & symlink-onto-target
  'mv f f',
  'mv f ./f',
  'mv f ../t/f',
  'mv f d/../f',
  'mv f p/f',
  'mv f .',
  'mv -n f f',
  'mv -v f f',
  'mv -- f f',
  'mv -f f f',
  'mv -T f f',
  'mv f f/',
  'mv f/ f',
  'mv d/a ld/a',
  'mv d d',
  'mv d d/',
  'mv d .',
  'mv d ./d',
  'mv d ../t/d',
  'mv d p/d',
  'mv -n d d',
  'mv -v d d',
  'mv l l',
  'mv l ./l',
  'mv l ../t/l',
  'mv l p/l',
  'mv l .',
  'mv -n l l',
  'mv -v l l',
  'mv f l',
  'mv l f',
  'mv l3 f',
  'mv -n f l',
  'mv -n l f',
  'mv -v f l',
  'mv -v l f',
  'mv ld ld',
  'mv ld .',
  'mv ld d',
  'mv d ld',
  'mv . .',

  // Multiple sources where one is the destination or inside it
  'cp d/a f d/',
  'cp f d/a d/',
  'cp -n d/a f d/',
  'cp -r d/lf f d/',
  'cp -r l f .',
  'cp -r g d/a d/',
  'cp -r d f d/sub',
  'mv d/a f d/',
  'mv f d/a d/',
  'mv g d/a d/',
  'mv -n d/a f d/',
  'mv d f d/sub',

  // Hard links: shell has no `ln` builtin today (exit 127)
  'ln f h',
] as const;

interface Row {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: string;
}

const INIT_TREE =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/x[644]="x" dangling@nope f[640]="f" g[644]="g" l@f l2@f l3@l ld@d loop@loop lsub@d/sub p@.';

const ok = (tree = INIT_TREE, stdout = '', stderr = ''): Row => ({
  exit: 0,
  stdout,
  stderr,
  tree,
});
const failed = (stderr: string, exit = 1, tree = INIT_TREE): Row => ({
  exit,
  stdout: '',
  stderr,
  tree,
});

const CP_DIAG =
  'cp/mv diagnostic names absolute paths, -n deprecation warning, or wording differs (backlog shell/cp-mv-diagnostics-name-operand)';
const CP_INTO_SUBTREE =
  'GNU partially copies in nondeterministic readdir order before its cycle error; rifty refuses up front leaving the tree unchanged (backlog shell/cp-mv-per-operand-plan)';
const CP_DOT_SOURCE =
  'trailing `/.` / `.` basename normalization differs (backlog shell/cp-recursive-dot-source, shell/cp-mv-diagnostics-name-operand)';
const VFS_PATH_WALK =
  'trailing slash on a file (`f/`) and `mv .` are path-walk / kernel EBUSY rules (backlog vfs/one-path-walk-for-consumers)';
const UNIMPLEMENTED_FLAG = 'unimplemented flag throws loud NotImplementedError (compat ceiling)';
const NO_LN = 'shell has no `ln` builtin and VFS has no hard links (exit 127)';

const TREE_D_F =
  'd[750]/ d/a[644]="da" d/f[640]="f" d/lf@../f d/sub[755]/ d/sub/x[644]="x" dangling@nope f[640]="f" g[644]="g" l@f l2@f l3@l ld@d loop@loop lsub@d/sub p@.';
const TREE_DSUB_F_CP =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/f[640]="f" d/sub/x[644]="x" dangling@nope f[640]="f" g[644]="g" l@f l2@f l3@l ld@d loop@loop lsub@d/sub p@.';
const TREE_DSUB_F_MV =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/f[640]="f" d/sub/x[644]="x" dangling@nope g[644]="g" l@f l2@f l3@l ld@d loop@loop lsub@d/sub p@.';
const TREE_MV_L_L2 =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/x[644]="x" dangling@nope f[640]="f" g[644]="g" l2@f l3@l ld@d loop@loop lsub@d/sub p@.';
const TREE_MV_F_L =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/x[644]="x" dangling@nope g[644]="g" l[640]="f" l2@f l3@l ld@d loop@loop lsub@d/sub p@.';

/** Rifty's row where it is not GNU's, with why. */
const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {
  // -n deprecation warning absent in rifty (tree and exit match GNU)
  'cp -n f f': { why: CP_DIAG, row: ok() },
  'cp -n l f': { why: CP_DIAG, row: ok() },
  'cp -n f l': { why: CP_DIAG, row: ok() },
  'cp -rn l f': { why: CP_DIAG, row: ok() },
  'cp -rn f l': { why: CP_DIAG, row: ok() },
  'cp -n l l2': { why: CP_DIAG, row: ok() },
  'cp -rn l l2': { why: CP_DIAG, row: ok() },
  'cp -rn l l': { why: CP_DIAG, row: ok() },
  'cp -rn l .': { why: CP_DIAG, row: ok() },
  'cp -rn dangling dangling': { why: CP_DIAG, row: ok() },
  'cp -rn l dangling': { why: CP_DIAG, row: ok() },
  'cp -rn d .': { why: CP_DIAG, row: ok() },
  'cp -n d/a f d/': { why: CP_DIAG, row: ok(TREE_D_F) },

  // Diagnostic path / wording differences only (tree and exit match GNU)
  'cp dangling dangling': {
    why: CP_DIAG,
    row: failed("cp: cannot stat '/t/dangling': No such file or directory\n"),
  },
  'cp dangling .': {
    why: CP_DIAG,
    row: failed("cp: cannot stat '/t/dangling': No such file or directory\n"),
  },
  'cp -n f dangling': {
    why: CP_DIAG,
    row: failed("cp: not writing through dangling symlink '/t/dangling'\n"),
  },
  'cp -rn f dangling': {
    why: CP_DIAG,
    row: failed("cp: not writing through dangling symlink '/t/dangling'\n"),
  },
  'cp -rv l l2': { why: CP_DIAG, row: ok(INIT_TREE, "'/t/l' -> '/t/l2'\n") },
  'mv -v l l2': { why: CP_DIAG, row: ok(TREE_MV_L_L2, "renamed '/t/l' -> '/t/l2'\n") },
  'mv -v f l': { why: CP_DIAG, row: ok(TREE_MV_F_L, "renamed '/t/f' -> '/t/l'\n") },
  'cp d d': { why: CP_DIAG, row: failed("cp: -r not specified; omitting directory '/t/d'\n") },
  'mv d d': { why: CP_DIAG, row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n") },
  'mv d d/': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv d ./d': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv d ../t/d': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv d p/d': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv -n d d': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv -v d d': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv d ld': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/d': Invalid argument\n"),
  },
  'mv d d/sub': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/d': Invalid argument\n"),
  },
  'mv d d/sub/new': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/new': Invalid argument\n"),
  },
  'mv -n d d/sub': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/d': Invalid argument\n"),
  },
  'mv -v d d/sub': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/d': Invalid argument\n"),
  },
  'mv d lsub': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/d': Invalid argument\n"),
  },
  'mv d lsub/new': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/lsub/new': Invalid argument\n"),
  },
  'mv d f d/sub': {
    why: CP_DIAG,
    row: failed("mv: cannot move '/t/d' to '/t/d/sub/d': Invalid argument\n", 1, TREE_DSUB_F_MV),
  },

  // Directory-into-itself / subtree: GNU partially copies in readdir order; rifty refuses cleanly up front
  'cp -r d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -R d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d d/': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d ./d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d ../t/d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d p/d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -rn d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -rp d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -rv d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r -- d d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d ld': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d/ d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -R d d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -r d d/sub/new': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/new'\n"),
  },
  'cp -rn d d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -rp d d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -rv d d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -r d lsub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -r d lsub/new': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/lsub/new'\n"),
  },
  'cp -r d/ d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n"),
  },
  'cp -r . d': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t', into itself, '/t/d/t'\n"),
  },
  'cp -r . d/new': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t', into itself, '/t/d/new'\n"),
  },
  'cp -r d/sub/.. d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed("cp: cannot copy a directory, '/t/d/sub/..', into itself, '/t/d/sub/d'\n"),
  },
  'cp -r d f d/sub': {
    why: CP_INTO_SUBTREE,
    row: failed(
      "cp: cannot copy a directory, '/t/d', into itself, '/t/d/sub/d'\n",
      1,
      TREE_DSUB_F_CP,
    ),
  },

  // Trailing `/.` / `.` basename normalization
  'cp -r . .': {
    why: CP_DOT_SOURCE,
    row: failed("cp: cannot copy a directory, '/t', into itself, '/t/t'\n"),
  },
  'cp -r d/. d': {
    why: CP_DOT_SOURCE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },
  'cp -r d/. d/.': {
    why: CP_DOT_SOURCE,
    row: failed("cp: cannot copy a directory, '/t/d', into itself, '/t/d/d'\n"),
  },

  // Path-walk trailing slash on a file and `mv .` (owned by vfs/one-path-walk-for-consumers)
  'cp f f/': { why: VFS_PATH_WALK, row: failed("cp: 'f' and 'f/' are the same file\n") },
  'cp f/ f': { why: VFS_PATH_WALK, row: failed("cp: 'f/' and 'f' are the same file\n") },
  'mv f f/': { why: VFS_PATH_WALK, row: failed("mv: 'f' and 'f/' are the same file\n") },
  'mv f/ f': { why: VFS_PATH_WALK, row: failed("mv: 'f/' and 'f' are the same file\n") },
  'mv . .': {
    why: VFS_PATH_WALK,
    row: failed("mv: cannot move '/t' to '/t/t': Invalid argument\n"),
  },

  // Loud unimplemented flags
  'cp -f f f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-f (flag -f not implemented)\n'),
  },
  'cp -a f f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-a (flag -a not implemented)\n'),
  },
  'cp -T f f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-T (flag -T not implemented)\n'),
  },
  'cp -f l f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-f (flag -f not implemented)\n'),
  },
  'cp -f f l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-f (flag -f not implemented)\n'),
  },
  'cp -a l f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-a (flag -a not implemented)\n'),
  },
  'cp -a f l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-a (flag -a not implemented)\n'),
  },
  'cp -T l f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-T (flag -T not implemented)\n'),
  },
  'cp -T f l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-T (flag -T not implemented)\n'),
  },
  'cp -f l l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-f (flag -f not implemented)\n'),
  },
  'cp -a l l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-a (flag -a not implemented)\n'),
  },
  'cp -T l l': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-T (flag -T not implemented)\n'),
  },
  'cp -a d d': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-a (flag -a not implemented)\n'),
  },
  'cp -r -T d d': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('cp: Not implemented: shell.cp.-T (flag -T not implemented)\n'),
  },
  'mv -f f f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('mv: Not implemented: shell.mv.-f (flag -f not implemented)\n'),
  },
  'mv -T f f': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('mv: Not implemented: shell.mv.-T (flag -T not implemented)\n'),
  },
  'mv -T d d/sub': {
    why: UNIMPLEMENTED_FLAG,
    row: failed('mv: Not implemented: shell.mv.-T (flag -T not implemented)\n'),
  },

  // Hard links: no `ln` command in rifty shell
  'ln f h': { why: NO_LN, row: failed('ln: command not found\n', 127) },
};

const enc = new TextEncoder();
const dec = new TextDecoder();

function dump(
  read: (p: string) => {
    dir: boolean;
    link: string | null;
    mode: number;
    children: () => string[];
    text: () => string;
  },
  root: string,
): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const e = read(p);
    const m = (e.mode & 0o7777).toString(8);
    if (e.link !== null) {
      out.push(`${n}@${e.link}`);
      return;
    }
    if (!e.dir) {
      out.push(`${n}[${m}]=${JSON.stringify(e.text())}`);
      return;
    }
    out.push(`${n}[${m}]/`);
    for (const c of e.children().sort()) walk(`${p}/${c}`, `${n}/${c}`);
  };
  for (const c of read(root).children().sort()) walk(`${root}/${c}`, c);
  return out.join(' ');
}

function linux(command: string): Row {
  const outer = mkdtempSync(join(tmpdir(), 'same-entry-'));
  const dir = join(outer, 't');
  try {
    mkdirSync(join(dir, 'd', 'sub'), { recursive: true });
    chmodSync(dir, 0o755);
    chmodSync(join(dir, 'd'), 0o750);
    chmodSync(join(dir, 'd', 'sub'), 0o755);
    writeFileSync(join(dir, 'f'), 'f');
    chmodSync(join(dir, 'f'), 0o640);
    writeFileSync(join(dir, 'g'), 'g');
    chmodSync(join(dir, 'g'), 0o644);
    writeFileSync(join(dir, 'd', 'a'), 'da');
    chmodSync(join(dir, 'd', 'a'), 0o644);
    writeFileSync(join(dir, 'd', 'sub', 'x'), 'x');
    chmodSync(join(dir, 'd', 'sub', 'x'), 0o644);
    symlinkSync('f', join(dir, 'l'));
    symlinkSync('f', join(dir, 'l2'));
    symlinkSync('l', join(dir, 'l3'));
    symlinkSync('nope', join(dir, 'dangling'));
    symlinkSync('../f', join(dir, 'd', 'lf'));
    symlinkSync('d', join(dir, 'ld'));
    symlinkSync('loop', join(dir, 'loop'));
    symlinkSync('d/sub', join(dir, 'lsub'));
    symlinkSync('.', join(dir, 'p'));

    const got = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
    });
    const tree = dump((p) => {
      const st = lstatSync(p);
      return {
        dir: st.isDirectory(),
        link: st.isSymbolicLink() ? readlinkSync(p) : null,
        mode: st.mode,
        children: () => readdirSync(p),
        text: () => readFileSync(p, 'utf8'),
      };
    }, dir);
    return {
      exit: got.status,
      stdout: got.stdout.replaceAll(dir, '/t'),
      stderr: got.stderr.replaceAll('bash: line 1: ', '').replaceAll(dir, '/t'),
      tree,
    };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

function seedTree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/d/sub', { recursive: true });
  fs.chmodSync('/t', 0o755);
  fs.chmodSync('/t/d', 0o750);
  fs.chmodSync('/t/d/sub', 0o755);
  fs.writeFileSync('/t/f', enc.encode('f'), 0o640);
  fs.writeFileSync('/t/g', enc.encode('g'), 0o644);
  fs.writeFileSync('/t/d/a', enc.encode('da'), 0o644);
  fs.writeFileSync('/t/d/sub/x', enc.encode('x'), 0o644);
  fs.symlinkSync('f', '/t/l');
  fs.symlinkSync('f', '/t/l2');
  fs.symlinkSync('l', '/t/l3');
  fs.symlinkSync('nope', '/t/dangling');
  fs.symlinkSync('../f', '/t/d/lf');
  fs.symlinkSync('d', '/t/ld');
  fs.symlinkSync('loop', '/t/loop');
  fs.symlinkSync('d/sub', '/t/lsub');
  fs.symlinkSync('.', '/t/p');
  return fs;
}

async function rifty(
  command: string,
  options: {
    onIntents?: (intents: readonly VfsMutationIntent[]) => void;
    onBefore?: (fs: MemoryFsSync) => void;
    onAfter?: (fs: MemoryFsSync) => void;
  } = {},
): Promise<Row> {
  const fs = seedTree();
  options.onBefore?.(fs);
  const got = await new Shell({
    cwd: '/t',
    fileSystem: fs,
    ...(options.onIntents
      ? {
          mutationGuard: async (intents, apply) => {
            options.onIntents!(intents);
            return await apply();
          },
        }
      : {}),
  }).run(command);
  options.onAfter?.(fs);
  const tree = dump((p) => {
    const st = fs.lstatSync(p);
    return {
      dir: st.isDirectory,
      link: st.isSymbolicLink ? fs.readlinkSync(p) : null,
      mode: st.mode ?? 0,
      children: () => fs.readdirSync(p).map((e) => e.name),
      text: () => dec.decode(fs.readFileBytesSync(p)),
    };
  }, '/t');
  return { exit: got.exitCode, stdout: got.stdout, stderr: got.stderr, tree };
}

describe('cp/mv same-entry and into-subtree: rifty sh as live GNU bash/coreutils, or declared', () => {
  for (const command of CELLS) {
    it(command, async () => {
      const gnu = linux(command);
      const row = await rifty(command);
      const pin = DECLARED[command];
      if (pin === undefined) {
        expect(row).toEqual(gnu);
        return;
      }
      expect(row).toEqual(pin.row);
      // Still not GNU's answer: else the declaration is stale.
      expect(row).not.toEqual(gnu);
    });
  }
});

describe('same-entry cp does not rewrite or bump mtime on the existing file', () => {
  for (const command of ['cp f f', 'cp f ./f', 'cp f l', 'cp l f', 'cp -r f l', 'cp l l2']) {
    it(command, async () => {
      let mtimeAfter = 0;
      const row = await rifty(command, {
        onBefore: (fs) => fs.utimes('/t/f', 1000, 1000),
        onAfter: (fs) => {
          mtimeAfter = fs.statSync('/t/f').mtime ?? 0;
        },
      });
      expect(row.exit).toBe(1);
      expect(mtimeAfter).toBe(1000);
    });
  }
});

describe('mutation guard declarations: refused/skipped same-entry and -n operands declare no intent', () => {
  const cases: ReadonlyArray<{
    readonly command: string;
    readonly expected: readonly VfsMutationIntent[];
  }> = [
    // Refused same-entry & symlink-onto-target: zero intents
    { command: 'cp f f', expected: [] },
    { command: 'cp f ./f', expected: [] },
    { command: 'cp f ../t/f', expected: [] },
    { command: 'cp f p/f', expected: [] },
    { command: 'cp f .', expected: [] },
    { command: 'cp d/a ld/a', expected: [] },
    { command: 'cp l f', expected: [] },
    { command: 'cp f l', expected: [] },
    { command: 'cp -r l f', expected: [] },
    { command: 'cp -r f l', expected: [] },
    { command: 'cp -r l3 f', expected: [] },
    { command: 'cp l l2', expected: [] },
    { command: 'cp -r l l', expected: [] },
    { command: 'cp -r l .', expected: [] },
    { command: 'cp -r l p/l', expected: [] },
    { command: 'cp -r d/lf ld/lf', expected: [] },
    { command: 'cp -r d/lf ld', expected: [] },
    { command: 'cp -r l p', expected: [] },
    { command: 'cp -r p/l p', expected: [] },
    { command: 'cp -r ld/lf ld', expected: [] },
    { command: 'cp -r dangling dangling', expected: [] },
    { command: 'cp dangling dangling', expected: [] },
    { command: 'cp dangling .', expected: [] },
    { command: 'cp nope x', expected: [] },
    { command: 'cp d d', expected: [] },
    { command: 'mv nope x', expected: [] },
    { command: 'cp -r dangling p/dangling', expected: [] },
    { command: 'cp -r dangling .', expected: [] },
    { command: 'cp -r loop loop', expected: [] },
    { command: 'cp -r ld .', expected: [] },
    { command: 'cp -r d .', expected: [] },
    { command: 'cp -r l f .', expected: [] },
    { command: 'mv f f', expected: [] },
    { command: 'mv f .', expected: [] },
    { command: 'mv d .', expected: [] },
    { command: 'mv l l', expected: [] },
    { command: 'mv l p/l', expected: [] },
    { command: 'mv l f', expected: [] },
    { command: 'mv l3 f', expected: [] },
    { command: 'mv dangling dangling', expected: [] },
    { command: 'mv loop loop', expected: [] },
    { command: 'mv ld .', expected: [] },

    // -n no-clobber skips (including dangling symlinks): zero intents
    { command: 'cp -n f f', expected: [] },
    { command: 'cp -rn l l', expected: [] },
    { command: 'cp -rn dangling dangling', expected: [] },
    { command: 'cp -rn l dangling', expected: [] },
    { command: 'cp -rn d .', expected: [] },
    { command: 'mv -n f f', expected: [] },
    { command: 'mv -n l l2', expected: [] },
    { command: 'mv -n f l', expected: [] },
    { command: 'mv -n l f', expected: [] },
    { command: 'mv -n dangling dangling', expected: [] },
    { command: 'mv -n f dangling', expected: [] },

    // Multi-source: only the accepted operand declares an intent
    {
      command: 'cp d/a f d/',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'cp f d/a d/',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'cp -n d/a f d/',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'cp -r d/lf f d/',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'cp -r g d/a d/',
      expected: [{ kind: 'copy', sourcePath: '/t/g', targetPath: '/t/d/g' }],
    },
    {
      command: 'mv d/a f d/',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'mv f d/a d/',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    {
      command: 'mv g d/a d/',
      expected: [{ kind: 'rename', sourcePath: '/t/g', targetPath: '/t/d/g' }],
    },
    {
      command: 'mv -n d/a f d/',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },

    // Accepted single-operand moves/copies: exact intent
    {
      command: 'mv f l',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/l' }],
    },
    {
      command: 'cp -r l l2',
      expected: [{ kind: 'copy', sourcePath: '/t/l', targetPath: '/t/l2' }],
    },
    {
      command: 'mv l l2',
      expected: [{ kind: 'rename', sourcePath: '/t/l', targetPath: '/t/l2' }],
    },
    {
      command: 'mv ld d/sub',
      expected: [{ kind: 'rename', sourcePath: '/t/ld', targetPath: '/t/d/sub/ld' }],
    },
  ];

  for (const { command, expected } of cases) {
    it(command, async () => {
      const seen: VfsMutationIntent[] = [];
      await rifty(command, { onIntents: (intents) => seen.push(...intents) });
      expect(seen).toEqual(expected);
    });
  }
});

type CustomTreeSpec = Readonly<
  Record<string, readonly ['d', number] | readonly ['f', string, number] | readonly ['l', string]>
>;

function runLinuxCustom(command: string, spec: CustomTreeSpec): Row {
  const outer = mkdtempSync(join(tmpdir(), 'same-entry-custom-'));
  const dir = join(outer, 't');
  try {
    mkdirSync(dir);
    chmodSync(dir, 0o755);
    for (const [rel, entry] of Object.entries(spec)) {
      const at = join(dir, rel);
      if (entry[0] === 'd') {
        mkdirSync(at, { recursive: true });
        chmodSync(at, entry[1]);
      } else if (entry[0] === 'f') {
        writeFileSync(at, entry[1]);
        chmodSync(at, entry[2]);
      } else {
        symlinkSync(entry[1], at);
      }
    }
    const got = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
    });
    const tree = dump((p) => {
      const st = lstatSync(p);
      return {
        dir: st.isDirectory(),
        link: st.isSymbolicLink() ? readlinkSync(p) : null,
        mode: st.mode,
        children: () => readdirSync(p),
        text: () => readFileSync(p, 'utf8'),
      };
    }, dir);
    return {
      exit: got.status,
      stdout: got.stdout.replaceAll(dir, '/t'),
      stderr: got.stderr.replaceAll('bash: line 1: ', '').replaceAll(dir, '/t'),
      tree,
    };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

function seedCustom(spec: CustomTreeSpec): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t', { recursive: true });
  fs.chmodSync('/t', 0o755);
  for (const [rel, entry] of Object.entries(spec)) {
    const at = `/t/${rel}`;
    if (entry[0] === 'd') {
      fs.mkdirSync(at, { recursive: true });
      fs.chmodSync(at, entry[1]);
    } else if (entry[0] === 'f') {
      fs.writeFileSync(at, enc.encode(entry[1]), entry[2]);
      fs.chmodSync(at, entry[2]);
    } else {
      fs.symlinkSync(entry[1], at);
    }
  }
  return fs;
}

function snapshotEntries(fs: MemoryFsSync, root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (p: string): void => {
    const st = fs.lstatSync(p);
    const m = ((st.mode ?? 0) & 0o7777).toString(8);
    if (st.isSymbolicLink) {
      out.set(p, `@${fs.readlinkSync(p)}@${st.mtime ?? 0}`);
      return;
    }
    if (!st.isDirectory) {
      out.set(p, `[${m}]=${JSON.stringify(dec.decode(fs.readFileBytesSync(p)))}@${st.mtime ?? 0}`);
      return;
    }
    out.set(p, `[${m}]/`);
    for (const c of fs
      .readdirSync(p)
      .map((e) => e.name)
      .sort()) {
      walk(`${p}/${c}`);
    }
  };
  for (const c of fs
    .readdirSync(root)
    .map((e) => e.name)
    .sort()) {
    walk(`${root}/${c}`);
  }
  return out;
}

function resolveCoverageRoots(fs: MemoryFsSync, intents: readonly VfsMutationIntent[]): string[] {
  const lv = linkView(fs);
  const roots: string[] = [];
  const add = (p: string, follow: boolean): void => {
    try {
      roots.push(lv.canonical(p, follow));
    } catch {
      roots.push(p);
    }
  };
  for (const intent of intents) {
    if ('path' in intent) {
      add(intent.path, false);
    } else {
      add(intent.targetPath, false);
      add(intent.targetPath, true);
      if (intent.kind === 'rename') add(intent.sourcePath, false);
    }
  }
  return roots;
}

async function runWithIntentCoverage(
  command: string,
  fs: MemoryFsSync,
): Promise<{
  readonly row: Row;
  readonly batches: readonly (readonly VfsMutationIntent[])[];
  readonly undeclaredMutations: readonly string[];
}> {
  const before = snapshotEntries(fs, '/t');
  const batches: VfsMutationIntent[][] = [];
  const coveredRoots: string[] = [];
  const got = await new Shell({
    cwd: '/t',
    fileSystem: fs,
    mutationGuard: async (intents, apply) => {
      batches.push([...intents]);
      coveredRoots.push(...resolveCoverageRoots(fs, intents));
      return await apply();
    },
  }).run(command);
  const after = snapshotEntries(fs, '/t');
  const mutated: string[] = [];
  for (const [p, v] of before) if (after.get(p) !== v) mutated.push(p);
  for (const p of after.keys()) if (!before.has(p)) mutated.push(p);
  const undeclaredMutations = mutated.filter(
    (p) => !coveredRoots.some((root) => p === root || p.startsWith(`${root}/`)),
  );
  const tree = dump((p) => {
    const st = fs.lstatSync(p);
    return {
      dir: st.isDirectory,
      link: st.isSymbolicLink ? fs.readlinkSync(p) : null,
      mode: st.mode ?? 0,
      children: () => fs.readdirSync(p).map((e) => e.name),
      text: () => dec.decode(fs.readFileBytesSync(p)),
    };
  }, '/t');
  return {
    row: { exit: got.exitCode, stdout: got.stdout, stderr: got.stderr, tree },
    batches,
    undeclaredMutations,
  };
}

describe('recursive copyNode: child same-entry and kind-mismatch errors do not abort sibling traversal', () => {
  const SAME_CHILD_SPEC: CustomTreeSpec = {
    d: ['d', 0o750],
    'd/a': ['f', 'A', 0o644],
    'd/z': ['f', 'Z', 0o644],
    e: ['d', 0o755],
    'e/d': ['d', 0o755],
    'e/d/a': ['l', '../../d/a'],
  };

  for (const command of ['cp -r d e', 'cp -rp d e']) {
    it(`${command} refuses same-file child, preserves d/a mtime, and still copies sibling e/d/z as GNU`, async () => {
      const gnu = runLinuxCustom(command, SAME_CHILD_SPEC);
      const fs = seedCustom(SAME_CHILD_SPEC);
      fs.utimes('/t/d/a', 1000, 1000);
      const { row, undeclaredMutations } = await runWithIntentCoverage(command, fs);
      expect(row.exit).toBe(gnu.exit);
      expect(row.stdout).toBe(gnu.stdout);
      expect(row.tree).toBe(gnu.tree);
      expect(row.stderr).toBe("cp: '/t/d/a' and '/t/e/d/a' are the same file\n");
      expect(fs.statSync('/t/d/a').mtime).toBe(1000);
      expect(undeclaredMutations).toEqual([]);
    });
  }

  it('cp -r d e with recursive symlink-onto-target refuses link loop and still copies sibling e/d/z', async () => {
    const spec: CustomTreeSpec = {
      d: ['d', 0o750],
      'd/l': ['l', '../e/d/l'],
      'd/z': ['f', 'Z', 0o644],
      e: ['d', 0o755],
      'e/d': ['d', 0o755],
      'e/d/l': ['f', 'keep', 0o644],
    };
    const gnu = runLinuxCustom('cp -r d e', spec);
    const fs = seedCustom(spec);
    const { row, undeclaredMutations } = await runWithIntentCoverage('cp -r d e', fs);
    expect(row.exit).toBe(gnu.exit);
    expect(row.stdout).toBe(gnu.stdout);
    expect(row.tree).toBe(gnu.tree);
    expect(row.stderr).toBe("cp: '/t/d/l' and '/t/e/d/l' are the same file\n");
    expect(undeclaredMutations).toEqual([]);
  });

  it('cp -r d e with child directory kind-mismatch still copies sibling e/d/z as GNU', async () => {
    const spec: CustomTreeSpec = {
      d: ['d', 0o750],
      'd/a': ['f', 'A', 0o644],
      'd/z': ['f', 'Z', 0o644],
      e: ['d', 0o755],
      'e/d': ['d', 0o755],
      'e/d/a': ['d', 0o755],
    };
    const gnu = runLinuxCustom('cp -r d e', spec);
    const fs = seedCustom(spec);
    const { row, undeclaredMutations } = await runWithIntentCoverage('cp -r d e', fs);
    expect(row.exit).toBe(gnu.exit);
    expect(row.stdout).toBe(gnu.stdout);
    expect(row.tree).toBe(gnu.tree);
    expect(undeclaredMutations).toEqual([]);
  });
});

describe('intent-equals-mutated property: every mutated entry is covered by declared intents', () => {
  it('holds for every cp/mv cell in the table (zero undeclared mutations)', async () => {
    for (const command of CELLS) {
      if (!command.startsWith('cp ') && !command.startsWith('mv ')) continue;
      const fs = seedTree();
      const { undeclaredMutations } = await runWithIntentCoverage(command, fs);
      expect(undeclaredMutations, command).toEqual([]);
    }
  });

  const sequentialCases: ReadonlyArray<{
    readonly name: string;
    readonly command: string;
    readonly spec: CustomTreeSpec;
    readonly minIntents: number;
    readonly skipExactGnuStderr?: boolean;
  }> = [
    {
      name: 'cp -r sequential symlink retarget flips operand 2 from same-entry refusal to mutating',
      command: 'cp -r src1/d dest/d/x dest',
      spec: {
        src1: ['d', 0o755],
        dest: ['d', 0o755],
        a: ['d', 0o755],
        b: ['d', 0o755],
        'src1/d': ['l', '../b'],
        'dest/d': ['l', '../a'],
        'a/x': ['f', 'A', 0o644],
        'b/x': ['f', 'B', 0o644],
        'dest/x': ['l', '../a/x'],
      },
      minIntents: 2,
    },
    {
      name: 'mv sequential symlink retarget flips operand 2 from same-entry refusal to mutating',
      command: 'mv src1/d dest/d/x dest',
      spec: {
        src1: ['d', 0o755],
        dest: ['d', 0o755],
        b: ['d', 0o755],
        'src1/d': ['l', '../b'],
        'dest/d': ['l', '.'],
        'b/x': ['f', 'B', 0o644],
        'dest/x': ['f', 'A', 0o644],
      },
      minIntents: 2,
    },
    {
      name: 'mv sequential symlink retarget shifts operand 2 physical source from a/x to b/x',
      command: 'mv src1/d dest/d/x dest',
      spec: {
        src1: ['d', 0o755],
        dest: ['d', 0o755],
        a: ['d', 0o755],
        b: ['d', 0o755],
        'src1/d': ['l', '../b'],
        'dest/d': ['l', '../a'],
        'a/x': ['f', 'A', 0o644],
        'b/x': ['f', 'B', 0o644],
      },
      minIntents: 2,
    },
    {
      name: 'cp creates d/f on operand 1 so operand 2 becomes same-entry refusal with only 1 intent',
      command: 'cp f d/f d/',
      spec: {
        d: ['d', 0o755],
        f: ['f', 'F', 0o644],
      },
      minIntents: 1,
    },
    {
      name: 'mv removes parent dir on operand 1 so operand 2 inside it declares no stale intent',
      command: 'mv a a/x d/',
      spec: {
        a: ['d', 0o755],
        'a/x': ['f', 'X', 0o644],
        d: ['d', 0o755],
      },
      minIntents: 1,
      skipExactGnuStderr: true,
    },
    {
      name: 'mv symlink-aliased source shifts physical path from a/x to b/x and declares live source once',
      command: 'mv src1/d p/dest/d/x dest',
      spec: {
        src1: ['d', 0o755],
        dest: ['d', 0o755],
        a: ['d', 0o755],
        b: ['d', 0o755],
        p: ['l', '.'],
        'src1/d': ['l', '../b'],
        'dest/d': ['l', '../a'],
        'a/x': ['f', 'A', 0o644],
        'b/x': ['f', 'B', 0o644],
      },
      minIntents: 2,
    },
  ];

  for (const tc of sequentialCases) {
    it(tc.name, async () => {
      const gnu = runLinuxCustom(tc.command, tc.spec);
      const fs = seedCustom(tc.spec);
      const { row, batches, undeclaredMutations } = await runWithIntentCoverage(tc.command, fs);
      if (tc.skipExactGnuStderr) {
        expect(row.exit).toBe(gnu.exit);
        expect(row.stdout).toBe(gnu.stdout);
        expect(row.tree).toBe(gnu.tree);
      } else {
        expect(row).toEqual(gnu);
      }
      expect(undeclaredMutations).toEqual([]);
      const allIntents = batches.flat();
      expect(allIntents.length).toBe(tc.minIntents);
    });
  }
});

describe('declared gaps owned by backlog shell/cp-mv-per-operand-plan (pinned against live GNU)', () => {
  const PLAN_GAP_SPEC: CustomTreeSpec = {
    D: ['d', 0o755],
    'D/f': ['f', 'old', 0o600],
    'D/l': ['l', '../g'],
    'D/d': ['d', 0o755],
    'D/d/a': ['f', 'old-a', 0o644],
    d: ['d', 0o750],
    'd/a': ['f', 'da', 0o644],
    'd/b': ['f', 'db', 0o644],
    e: ['d', 0o755],
    f: ['f', 'f', 0o640],
    g: ['f', 'g', 0o644],
    l: ['l', 'f'],
    ld: ['l', 'd'],
  };

  const PLAN_DECLARED: ReadonlyArray<{
    readonly command: string;
    readonly dataLoss: boolean;
    readonly owner: 'shell/cp-mv-per-operand-plan';
    readonly why: string;
    readonly row: Row;
  }> = [
    {
      command: 'mv D/f f e',
      dataLoss: true,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'DATA LOSS (pre-existing on main): GNU refuses `will not overwrite just-created` keeping e/f="old"; rifty overwrites e/f with f and loses "old"',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/l@../g d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ e/f[640]="f" g[644]="g" l@f ld@d',
      },
    },
    {
      command: 'mv D/l l e',
      dataLoss: true,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'DATA LOSS (pre-existing on main): GNU refuses `will not overwrite just-created` keeping e/l@../g; rifty overwrites e/l with @f and loses D/l@../g',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/f[600]="old" d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ e/l@f f[640]="f" g[644]="g" ld@d',
      },
    },
    {
      command: 'cp D/f f e',
      dataLoss: false,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'GNU refuses `will not overwrite just-created` keeping e/f="old"; rifty overwrites e/f with f (sources kept)',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/f[600]="old" D/l@../g d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ e/f[600]="f" f[640]="f" g[644]="g" l@f ld@d',
      },
    },
    {
      command: 'cp d/a ld/a e',
      dataLoss: false,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'GNU refuses `will not overwrite just-created` on duplicate colliding destination; rifty exits 0',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/f[600]="old" D/l@../g d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ e/a[644]="da" f[640]="f" g[644]="g" l@f ld@d',
      },
    },
    {
      command: 'cp -rn d D',
      dataLoss: false,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'GNU merges missing children into existing destination directory D/d under -rn; rifty skips the directory operand whole',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/f[600]="old" D/l@../g d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ f[640]="f" g[644]="g" l@f ld@d',
      },
    },
    {
      command: 'cp -rn d f',
      dataLoss: false,
      owner: 'shell/cp-mv-per-operand-plan',
      why: 'GNU refuses directory-over-non-directory even under -rn (exit 1); rifty skips with exit 0',
      row: {
        exit: 0,
        stdout: '',
        stderr: '',
        tree: 'D[755]/ D/d[755]/ D/d/a[644]="old-a" D/f[600]="old" D/l@../g d[750]/ d/a[644]="da" d/b[644]="db" e[755]/ f[640]="f" g[644]="g" l@f ld@d',
      },
    },
  ];

  for (const pin of PLAN_DECLARED) {
    it(`[${pin.dataLoss ? 'DATA-LOSS ' : ''}${pin.owner}] ${pin.command}`, async () => {
      const gnu = runLinuxCustom(pin.command, PLAN_GAP_SPEC);
      const fs = seedCustom(PLAN_GAP_SPEC);
      const { row, undeclaredMutations } = await runWithIntentCoverage(pin.command, fs);
      expect(row).toEqual(pin.row);
      expect(row).not.toEqual(gnu);
      expect(undeclaredMutations).toEqual([]);
    });
  }
});

describe('multi-operand continuation on refusal: first, middle, and last (live GNU tree + exit)', () => {
  const CONTINUE_SPEC: CustomTreeSpec = {
    d: ['d', 0o750],
    'd/a': ['f', 'da', 0o644],
    e: ['d', 0o755],
    'e/s': ['f', 'same', 0o644],
    f: ['f', 'f', 0o640],
    g: ['f', 'g', 0o644],
  };

  for (const command of [
    'cp nope f g e',
    'cp f nope g e',
    'cp f g nope e',
    'cp e/s f g e',
    'cp f e/s g e',
    'cp f g e/s e',
    'cp d f g e',
    'cp f d g e',
    'cp f g d e',
    'cp -r nope f g e',
    'cp -r f nope g e',
    'cp -r f g nope e',
    'cp -r e/s f g e',
    'cp -r f e/s g e',
    'cp -r f g e/s e',
    'mv nope f g e',
    'mv f nope g e',
    'mv f g nope e',
    'mv e/s f g e',
    'mv f e/s g e',
    'mv f g e/s e',
    'mv e f g e',
    'mv f e g e',
    'mv f g e e',
  ]) {
    it(command, async () => {
      const gnu = runLinuxCustom(command, CONTINUE_SPEC);
      const fs = seedCustom(CONTINUE_SPEC);
      const { row, undeclaredMutations } = await runWithIntentCoverage(command, fs);
      expect(row.exit).toBe(gnu.exit);
      expect(row.stdout).toBe(gnu.stdout);
      expect(row.tree).toBe(gnu.tree);
      expect(undeclaredMutations).toEqual([]);
    });
  }
});

describe('fault: -n re-evaluates inside apply after async mutationGuard wait', () => {
  for (const [command, expectedExit, targetPath] of [
    ['cp -n f g', 0, '/t/g'],
    ['cp -rn f g', 0, '/t/g'],
    ['mv -n f g', 1, '/t/g'],
    ['cp -n f d', 0, '/t/d/f'],
    ['mv -n f d', 1, '/t/d/f'],
  ] as const) {
    it(`${command} preserves concurrent file created while waiting on mutationGuard`, async () => {
      const fs = seedCustom({ d: ['d', 0o755], f: ['f', 'F', 0o644] });
      const got = await new Shell({
        cwd: '/t',
        fileSystem: fs,
        mutationGuard: async (_intents, apply) => {
          fs.writeFileSync(targetPath, enc.encode('SAVED'), 0o644);
          return await apply();
        },
      }).run(command);
      expect(got.exitCode).toBe(expectedExit);
      expect(dec.decode(fs.readFileBytesSync(targetPath))).toBe('SAVED');
      expect(dec.decode(fs.readFileBytesSync('/t/f'))).toBe('F');
    });
  }
});

describe('symlink-to-self replacement and destination directory target_dirfd pinning (live GNU)', () => {
  const SELF_LINK_SPEC: CustomTreeSpec = {
    D: ['d', 0o755],
    'D/f': ['f', 'Df', 0o644],
    f: ['f', 'f', 0o640],
    p: ['l', '.'],
    q: ['d', 0o755],
    'q/p': ['l', 'D'],
  };

  for (const command of [
    'cp -r q/p p',
    'cp -r q/p ./p',
    'cp -r q/p p/',
    'cp -r q/p p/p',
    'cp -rp q/p p',
    'cp -r q/p f p',
    'mv q/p f p',
  ]) {
    it(command, async () => {
      const gnu = runLinuxCustom(command, SELF_LINK_SPEC);
      const fs = seedCustom(SELF_LINK_SPEC);
      const { row, undeclaredMutations } = await runWithIntentCoverage(command, fs);
      expect(row).toEqual(gnu);
      expect(undeclaredMutations).toEqual([]);
    });
  }
});

describe('declared DATA-LOSS rows owned by backlog vfs/one-path-walk-for-consumers (pinned against live GNU)', () => {
  const TRAILING_SPEC: CustomTreeSpec = {
    d: ['d', 0o750],
    f: ['f', 'f', 0o640],
    ld: ['l', 'd'],
    p: ['l', '.'],
  };

  const VFS_WALK_DATA_LOSS: ReadonlyArray<{
    readonly command: string;
    readonly dataLoss: true;
    readonly owner: 'vfs/one-path-walk-for-consumers';
    readonly row: Row;
  }> = [
    {
      command: 'cp -r p/. f',
      dataLoss: true,
      owner: 'vfs/one-path-walk-for-consumers',
      row: { exit: 0, stdout: '', stderr: '', tree: 'd[750]/ f@. ld@d p@.' },
    },
    {
      command: 'mv p/. f',
      dataLoss: true,
      owner: 'vfs/one-path-walk-for-consumers',
      row: { exit: 0, stdout: '', stderr: '', tree: 'd[750]/ f@. ld@d' },
    },
    {
      command: 'cp -r ld/ f',
      dataLoss: true,
      owner: 'vfs/one-path-walk-for-consumers',
      row: { exit: 0, stdout: '', stderr: '', tree: 'd[750]/ f@d ld@d p@.' },
    },
    {
      command: 'mv ld/ f',
      dataLoss: true,
      owner: 'vfs/one-path-walk-for-consumers',
      row: { exit: 0, stdout: '', stderr: '', tree: 'd[750]/ f@d p@.' },
    },
  ];

  for (const pin of VFS_WALK_DATA_LOSS) {
    it(`[DATA-LOSS ${pin.owner}] ${pin.command}`, async () => {
      const gnu = runLinuxCustom(pin.command, TRAILING_SPEC);
      const fs = seedCustom(TRAILING_SPEC);
      const { row, undeclaredMutations } = await runWithIntentCoverage(pin.command, fs);
      expect(row).toEqual(pin.row);
      expect(row).not.toEqual(gnu);
      expect(undeclaredMutations).toEqual([]);
    });
  }
});

describe('generated dimension: symlink to ., parent (..), and sibling dir (with/without trailing /) in nested jail', () => {
  const TMP_REAL = realpathSync(tmpdir());
  const assertInsideJail = (jail: string, target: string): void => {
    const realJail = realpathSync(jail);
    if (!realJail.startsWith(`${TMP_REAL}/same-entry-jail-`)) {
      throw new Error(`Refusing unsafe jail outside tmpdir: ${realJail}`);
    }
    const realTarget = realpathSync(target);
    if (realTarget !== realJail && !realTarget.startsWith(`${realJail}/`)) {
      throw new Error(`Refusing path escaping jail: ${realTarget}`);
    }
  };

  const seedJail = (
    mkd: (p: string, m: number) => void,
    mkf: (p: string, t: string, m: number) => void,
    mkl: (to: string, p: string) => void,
    base: string,
  ): void => {
    mkd(`${base}/jail/a/b/sib`, 0o755);
    mkf(`${base}/jail/a/b/sib/s`, 's', 0o644);
    const w = `${base}/jail/a/b/workspace`;
    mkd(`${w}/d`, 0o750);
    mkf(`${w}/d/a`, 'da', 0o644);
    mkd(`${w}/sibdir`, 0o755);
    mkf(`${w}/sibdir/x`, 'sx', 0o644);
    mkd(`${w}/q`, 0o755);
    mkf(`${w}/f`, 'f', 0o640);
    mkl('.', `${w}/pself`);
    mkl('..', `${w}/pparent`);
    mkl('sibdir', `${w}/psib`);
    mkl('sibdir', `${w}/q/pself`);
    mkl('../sib', `${w}/q/psib`);
  };

  const runLinuxJail = (command: string): Row => {
    const outer = mkdtempSync(join(tmpdir(), 'same-entry-jail-'));
    try {
      seedJail(
        (p, m) => {
          mkdirSync(p, { recursive: true });
          chmodSync(p, m);
        },
        (p, t, m) => {
          writeFileSync(p, t);
          chmodSync(p, m);
        },
        (to, p) => symlinkSync(to, p),
        outer,
      );
      const cwd = join(outer, 'jail', 'a', 'b', 'workspace');
      const dumpRoot = join(outer, 'jail', 'a', 'b');
      assertInsideJail(outer, cwd);
      assertInsideJail(outer, dumpRoot);
      const got = spawnSync('bash', ['-c', command], {
        cwd,
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        encoding: 'utf8',
      });
      const tree = dump((p) => {
        const st = lstatSync(p);
        return {
          dir: st.isDirectory(),
          link: st.isSymbolicLink() ? readlinkSync(p) : null,
          mode: st.mode,
          children: () => readdirSync(p),
          text: () => readFileSync(p, 'utf8'),
        };
      }, dumpRoot);
      return {
        exit: got.status,
        stdout: got.stdout.replaceAll(cwd, '/jail/a/b/workspace').replaceAll(dumpRoot, '/jail/a/b'),
        stderr: got.stderr
          .replaceAll('bash: line 1: ', '')
          .replaceAll(cwd, '/jail/a/b/workspace')
          .replaceAll(dumpRoot, '/jail/a/b'),
        tree,
      };
    } finally {
      assertInsideJail(outer, outer);
      rmSync(outer, { recursive: true, force: true });
    }
  };

  const runRiftyJail = async (command: string) => {
    const fs = new MemoryFsSync();
    seedJail(
      (p, m) => {
        fs.mkdirSync(p, { recursive: true });
        fs.chmodSync(p, m);
      },
      (p, t, m) => {
        fs.writeFileSync(p, enc.encode(t), m);
        fs.chmodSync(p, m);
      },
      (to, p) => fs.symlinkSync(to, p),
      '',
    );
    const before = snapshotEntries(fs, '/jail/a/b');
    const coveredRoots: string[] = [];
    const got = await new Shell({
      cwd: '/jail/a/b/workspace',
      fileSystem: fs,
      mutationGuard: async (intents, apply) => {
        coveredRoots.push(...resolveCoverageRoots(fs, intents));
        return await apply();
      },
    }).run(command);
    const after = snapshotEntries(fs, '/jail/a/b');
    const mutated: string[] = [];
    for (const [p, v] of before) if (after.get(p) !== v) mutated.push(p);
    for (const p of after.keys()) if (!before.has(p)) mutated.push(p);
    const undeclaredMutations = mutated.filter(
      (p) => !coveredRoots.some((root) => p === root || p.startsWith(`${root}/`)),
    );
    const tree = dump((p) => {
      const st = fs.lstatSync(p);
      return {
        dir: st.isDirectory,
        link: st.isSymbolicLink ? fs.readlinkSync(p) : null,
        mode: st.mode ?? 0,
        children: () => fs.readdirSync(p).map((e) => e.name),
        text: () => dec.decode(fs.readFileBytesSync(p)),
      };
    }, '/jail/a/b');
    return {
      row: { exit: got.exitCode, stdout: got.stdout, stderr: got.stderr, tree },
      undeclaredMutations,
    };
  };

  const JAIL_INIT =
    'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"';

  const JAIL_TRAILING_DECLARED: Readonly<
    Record<string, { readonly dataLoss: boolean; readonly tree: string }>
  > = {
    'cp -r pself/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@. workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r pself/ q/pself': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@. workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r pself/ d': {
      dataLoss: false,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/pself@. workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r pparent/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@.. workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r pparent/ q/pself': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@.. workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r pparent/ d': {
      dataLoss: false,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/pparent@.. workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r psib/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@sibdir workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'cp -r psib/ q/pself': {
      dataLoss: false,
      tree: JAIL_INIT,
    },
    'cp -r psib/ d': {
      dataLoss: false,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/psib@sibdir workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pself/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@. workspace/pparent@.. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pself/ q/pself': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pparent@.. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@. workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pself/ d': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/pself@. workspace/f[640]="f" workspace/pparent@.. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pparent/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@.. workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pparent/ q/pself': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@.. workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv pparent/ d': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/pparent@.. workspace/f[640]="f" workspace/pself@. workspace/psib@sibdir workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv psib/ f': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f@sibdir workspace/pparent@.. workspace/pself@. workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv psib/ q/pself': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
    'mv psib/ d': {
      dataLoss: true,
      tree: 'sib[755]/ sib/s[644]="s" workspace[755]/ workspace/d[750]/ workspace/d/a[644]="da" workspace/d/psib@sibdir workspace/f[640]="f" workspace/pparent@.. workspace/pself@. workspace/q[755]/ workspace/q/pself@sibdir workspace/q/psib@../sib workspace/sibdir[755]/ workspace/sibdir/x[644]="sx"',
    },
  };

  const DIR_LINKS = ['pself', 'pself/', 'pparent', 'pparent/', 'psib', 'psib/'] as const;
  const PARTNERS = ['f', 'q/pself', 'd'] as const;
  const JAIL_CELLS: string[] = [];
  for (const c of ['cp', 'cp -r', 'mv'] as const) {
    for (const dl of DIR_LINKS) {
      for (const p of PARTNERS) {
        JAIL_CELLS.push(`${c} ${dl} ${p}`);
        JAIL_CELLS.push(`${c} ${p} ${dl}`);
      }
    }
  }

  for (const command of JAIL_CELLS) {
    const trail = JAIL_TRAILING_DECLARED[command];
    const cpDiagMatch = /^cp (pself|pparent|psib|d|q\/pself)\/? /.exec(command);
    const label = trail
      ? `[${trail.dataLoss ? 'DATA-LOSS ' : ''}vfs/one-path-walk-for-consumers] ${command}`
      : cpDiagMatch
        ? `[shell/cp-mv-diagnostics-name-operand] ${command}`
        : command;
    it(label, async () => {
      const gnu = runLinuxJail(command);
      const { row, undeclaredMutations } = await runRiftyJail(command);
      expect(undeclaredMutations).toEqual([]);
      if (trail !== undefined) {
        expect(row).toEqual({ exit: 0, stdout: '', stderr: '', tree: trail.tree });
        expect(row).not.toEqual(gnu);
        return;
      }
      if (cpDiagMatch !== null) {
        const srcName = cpDiagMatch[1]!;
        const expectedErr =
          srcName === 'q/pself'
            ? "cp: cannot stat '/jail/a/b/workspace/q/pself': No such file or directory\n"
            : `cp: -r not specified; omitting directory '/jail/a/b/workspace/${srcName}'\n`;
        expect(row).toEqual({ exit: 1, stdout: '', stderr: expectedErr, tree: JAIL_INIT });
        expect(row).not.toEqual(gnu);
        return;
      }
      expect(row).toEqual(gnu);
    });
  }
});
