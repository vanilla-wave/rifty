/**
 * Pathname expansion (glob) parity table: which directory a pattern is expanded in and how its
 * matches are spelled, against GNU bash 5.2 / coreutils 9.4 (`LC_ALL=C`) recorded in an isolated
 * `unshare -Urm` pure tmpfs chroot (`fixtures/glob-pathname/linux.json`, `capture.mjs`).
 *
 * Cells outside this single-segment directory/spelling class (multi-segment globs, whole-word
 * `Token.quoted` partial quoting, backslash-escaped glob metacharacters, redirect target globs)
 * are declared with rifty's row and their backlog owner: pinned both ways so a fix reds its row.
 *
 *   /a "a"  /ab "ab"  /1 "1"  /.dot "dot"  /rd/r "r"  /rld -> /rd  /rlf -> /a
 *   /t/d/g "g"  /t/d/.dh "dh"  /t/d/sub/s "s"  /t/f "f"  /t/foo "foo"  /t/.h "h"
 *   /t/l -> f  /t/ld -> d  /t/dangling -> nope  /t/loop -> loop
 */

import { readFileSync } from 'node:fs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

interface Row {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: string;
}

interface Cell extends Row {
  readonly command: string;
}

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/glob-pathname/linux.json', import.meta.url), 'utf8'),
) as { readonly cells: readonly Cell[] };

const enc = new TextEncoder();
const dec = new TextDecoder();

function seedTree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.writeFileSync('/a', enc.encode('a'));
  fs.writeFileSync('/ab', enc.encode('ab'));
  fs.writeFileSync('/1', enc.encode('1'));
  fs.writeFileSync('/.dot', enc.encode('dot'));
  fs.mkdirSync('/rd', { recursive: true });
  fs.writeFileSync('/rd/r', enc.encode('r'));
  fs.symlinkSync('/rd', '/rld');
  fs.symlinkSync('/a', '/rlf');
  fs.mkdirSync('/t/d/sub', { recursive: true });
  fs.writeFileSync('/t/d/g', enc.encode('g'));
  fs.writeFileSync('/t/d/.dh', enc.encode('dh'));
  fs.writeFileSync('/t/d/sub/s', enc.encode('s'));
  fs.writeFileSync('/t/f', enc.encode('f'));
  fs.writeFileSync('/t/foo', enc.encode('foo'));
  fs.symlinkSync('f', '/t/l');
  fs.symlinkSync('d', '/t/ld');
  fs.symlinkSync('nope', '/t/dangling');
  fs.symlinkSync('loop', '/t/loop');
  fs.writeFileSync('/t/.h', enc.encode('h'));
  return fs;
}

function dumpTree(fs: MemoryFsSync): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink) {
      out.push(`${n}@${fs.readlinkSync(p)}`);
      return;
    }
    if (!st.isDirectory) {
      out.push(`${n}=${JSON.stringify(dec.decode(fs.readFileBytesSync(p)))}`);
      return;
    }
    out.push(`${n}/`);
    for (const c of fs
      .readdirSync(p)
      .map((e) => e.name)
      .sort()) {
      walk(p === '/' ? `/${c}` : `${p}/${c}`, `${n}/${c}`);
    }
  };
  for (const c of fs
    .readdirSync('/')
    .map((e) => e.name)
    .sort()) {
    walk(`/${c}`, c);
  }
  return out.join(' ');
}

const TREE = dumpTree(seedTree());
const ok = (stdout: string, tree = TREE): Row => ({ exit: 0, stdout, stderr: '', tree });

const MULTI_SEGMENT =
  'multi-segment globs (metacharacters in a non-final path segment) pass through literally (backlog shell/glob-expansion)';
const PARTIAL_QUOTING =
  'whole-word Token.quoted flag (ADR-0091) suppresses globbing whenever any quoted segment/expansion sets quoted=true (backlog shell/escaped-glob-quoting)';
const ESCAPED_META =
  'backslash-escaped glob metacharacters lose escape provenance in tokenize and still expand (backlog shell/escaped-glob-quoting)';
const REDIRECT_GLOB =
  'redirect targets bypass glob expansion and bash ambiguous-redirect checks (backlog shell/redirect-target-glob-and-quote-handling)';

const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {
  // Multi-segment globs (backlog shell/glob-expansion)
  "printf '[%s]\\n' */*": { why: MULTI_SEGMENT, row: ok('[*/*]\n') },
  "printf '[%s]\\n' /*/*": { why: MULTI_SEGMENT, row: ok('[/*/*]\n') },
  "printf '[%s]\\n' /t/*/*": { why: MULTI_SEGMENT, row: ok('[/t/*/*]\n') },
  "printf '[%s]\\n' */g": { why: MULTI_SEGMENT, row: ok('[*/g]\n') },

  // Partially-quoted words (ADR-0091 whole-word quoted flag; backlog shell/escaped-glob-quoting)
  'printf \'[%s]\\n\' "$UNSET"/*': { why: PARTIAL_QUOTING, row: ok('[/*]\n') },
  'rm -rf "$UNSET"/*': { why: PARTIAL_QUOTING, row: ok('') },
  'printf \'[%s]\\n\' "/t/"*': { why: PARTIAL_QUOTING, row: ok('[/t/*]\n') },
  "printf '[%s]\\n' '/'*": { why: PARTIAL_QUOTING, row: ok('[/*]\n') },
  'printf \'[%s]\\n\' f"o"*': { why: PARTIAL_QUOTING, row: ok('[fo*]\n') },
  'printf \'[%s]\\n\' "f"*': { why: PARTIAL_QUOTING, row: ok('[f*]\n') },
  "printf '[%s]\\n' 'f'*": { why: PARTIAL_QUOTING, row: ok('[f*]\n') },

  // Backslash-escaped glob metacharacters (backlog shell/escaped-glob-quoting)
  "printf '[%s]\\n' f\\*": { why: ESCAPED_META, row: ok('[f]\n[foo]\n') },
  "printf '[%s]\\n' /\\*": {
    why: ESCAPED_META,
    row: ok('[/1]\n[/a]\n[/ab]\n[/rd]\n[/rld]\n[/rlf]\n[/t]\n'),
  },
  "printf '[%s]\\n' f\\**": { why: ESCAPED_META, row: ok('[f]\n[foo]\n') },
  "printf '[%s]\\n' \\*": {
    why: ESCAPED_META,
    row: ok('[d]\n[dangling]\n[f]\n[foo]\n[l]\n[ld]\n[loop]\n'),
  },

  // Redirect target globs (backlog shell/redirect-target-glob-and-quote-handling)
  'echo hi > /t/f*o': {
    why: REDIRECT_GLOB,
    row: ok(
      '',
      '.dot="dot" 1="1" a="a" ab="ab" rd/ rd/r="r" rld@/rd rlf@/a t/ t/.h="h" t/d/ t/d/.dh="dh" t/d/g="g" t/d/sub/ t/d/sub/s="s" t/dangling@nope t/f="f" t/f*o="hi\\n" t/foo="foo" t/l@f t/ld@d t/loop@loop',
    ),
  },
  'echo hi > /t/f*': {
    why: REDIRECT_GLOB,
    row: ok(
      '',
      '.dot="dot" 1="1" a="a" ab="ab" rd/ rd/r="r" rld@/rd rlf@/a t/ t/.h="h" t/d/ t/d/.dh="dh" t/d/g="g" t/d/sub/ t/d/sub/s="s" t/dangling@nope t/f="f" t/f*="hi\\n" t/foo="foo" t/l@f t/ld@d t/loop@loop',
    ),
  },
  'echo hi > /*': {
    why: REDIRECT_GLOB,
    row: ok(
      '',
      '*="hi\\n" .dot="dot" 1="1" a="a" ab="ab" rd/ rd/r="r" rld@/rd rlf@/a t/ t/.h="h" t/d/ t/d/.dh="dh" t/d/g="g" t/d/sub/ t/d/sub/s="s" t/dangling@nope t/f="f" t/foo="foo" t/l@f t/ld@d t/loop@loop',
    ),
  },
  'echo hi > /a?': {
    why: REDIRECT_GLOB,
    row: ok(
      '',
      '.dot="dot" 1="1" a="a" a?="hi\\n" ab="ab" rd/ rd/r="r" rld@/rd rlf@/a t/ t/.h="h" t/d/ t/d/.dh="dh" t/d/g="g" t/d/sub/ t/d/sub/s="s" t/dangling@nope t/f="f" t/foo="foo" t/l@f t/ld@d t/loop@loop',
    ),
  },
  'cat < /t/f*o': {
    why: REDIRECT_GLOB,
    row: { exit: 1, stdout: '', stderr: 'cat: /t/f*o: No such file or directory\n', tree: TREE },
  },
  'cat < /t/f*': {
    why: REDIRECT_GLOB,
    row: { exit: 1, stdout: '', stderr: 'cat: /t/f*: No such file or directory\n', tree: TREE },
  },
};

describe('glob pathname expansion: rifty as GNU bash 5.2 / coreutils 9.4, or declared', () => {
  for (const cell of fixture.cells) {
    it(cell.command, async () => {
      const fs = seedTree();
      const got = await new Shell({ cwd: '/t', fileSystem: fs }).run(cell.command);
      const row: Row = {
        exit: got.exitCode,
        stdout: got.stdout,
        stderr: got.stderr,
        tree: dumpTree(fs),
      };
      const gnu: Row = {
        exit: cell.exit,
        stdout: cell.stdout,
        stderr: cell.stderr,
        tree: cell.tree,
      };
      const pin = DECLARED[cell.command];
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
