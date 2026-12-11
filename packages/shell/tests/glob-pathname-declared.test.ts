/**
 * Pathname expansion (glob) parity table: which directory a pattern is expanded in and how its
 * matches are spelled, against GNU bash 5.2 / coreutils 9.4 (`LC_ALL=C`) recorded in an isolated
 * `unshare -Urm` pure tmpfs chroot (`fixtures/glob-pathname/linux.json`, `capture.mjs`).
 *
 * Cells outside this single-segment directory/spelling class (multi-segment globs, redirect target
 * globs) are declared with rifty's row and their backlog owner: pinned both ways so a fix reds its
 * row. Escaped and partially quoted words assert GNU bash's answer directly (per-character quote
 * provenance is part of this PR).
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
  readonly id?: string;
  readonly command: string;
  readonly extra?: ReadonlyArray<readonly [string, string]>;
  readonly customTree?: boolean;
  readonly files?: ReadonlyArray<readonly [string, string]>;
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

function seedForCell(cell: Cell): MemoryFsSync {
  const fs = cell.customTree ? new MemoryFsSync() : seedTree();
  if (cell.customTree) fs.mkdirSync('/t', { recursive: true });
  for (const [path, content] of cell.files ?? cell.extra ?? []) {
    const dir = path.slice(0, path.lastIndexOf('/')) || '/';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path, enc.encode(content));
  }
  return fs;
}

function cellKey(cell: Cell): string {
  return cell.id ?? cell.command;
}

function parseTreeEntries(tree: string): Map<string, string> {
  const entries = new Map<string, string>();
  let i = 0;
  while (i < tree.length) {
    while (i < tree.length && tree[i] === ' ') i++;
    if (i >= tree.length) break;
    const start = i;
    let inStr = false;
    let esc = false;
    while (i < tree.length) {
      const c = tree[i]!;
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        i++;
        continue;
      }
      if (c === ' ') break;
      if (c === '"') inStr = true;
      i++;
    }
    const token = tree.slice(start, i);
    const eq = token.indexOf('=');
    const at = token.indexOf('@');
    let path = token;
    if (eq !== -1 && (at === -1 || eq < at)) path = token.slice(0, eq);
    else if (at !== -1) path = token.slice(0, at);
    else if (token.endsWith('/')) path = token.slice(0, -1);
    entries.set(path, token);
  }
  return entries;
}

const TREE = dumpTree(seedTree());
const ok = (stdout: string, tree = TREE): Row => ({ exit: 0, stdout, stderr: '', tree });

const MULTI_SEGMENT =
  'multi-segment globs (metacharacters in a non-final path segment) pass through literally (backlog shell/glob-expansion)';
const MULTI_SEGMENT_LITERAL_STAR =
  "multi-segment glob with a directory literally named '*' passes through literally (backlog shell/glob-expansion; bash-equal on main by accident; head keeps what bash removes)";
const REDIRECT_GLOB =
  'redirect targets bypass glob expansion and bash ambiguous-redirect checks (backlog shell/redirect-target-glob-and-quote-handling)';

const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {
  // Multi-segment globs (backlog shell/glob-expansion)
  "printf '[%s]\\n' */*": { why: MULTI_SEGMENT, row: ok('[*/*]\n') },
  "printf '[%s]\\n' /*/*": { why: MULTI_SEGMENT, row: ok('[/*/*]\n') },
  "printf '[%s]\\n' /t/*/*": { why: MULTI_SEGMENT, row: ok('[/t/*/*]\n') },
  "printf '[%s]\\n' */g": { why: MULTI_SEGMENT, row: ok('[*/g]\n') },
  "literal-star-dir: printf '[%s]\\n' */*": {
    why: MULTI_SEGMENT_LITERAL_STAR,
    row: ok('[*/*]\n', 't/ t/*/ t/*/one="KEEP"'),
  },
  'literal-star-dir: rm -rf */*': {
    why: MULTI_SEGMENT_LITERAL_STAR,
    row: ok('', 't/ t/*/ t/*/one="KEEP"'),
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
    const key = cellKey(cell);
    it(key, async () => {
      const fs = seedForCell(cell);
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
      const pin = DECLARED[key];
      if (pin === undefined) {
        expect(row).toEqual(gnu);
        return;
      }
      expect(row).toEqual(pin.row);
      // Still not GNU's answer: else the declaration is stale.
      expect(row).not.toEqual(gnu);
    });
  }

  it('mutating cells: entries rifty removes or moves are a subset of bash', async () => {
    const mutating = fixture.cells.filter(
      (c) =>
        c.command.startsWith('rm ') || c.command.startsWith('mv ') || c.command.startsWith('cp '),
    );
    const violations: Array<{ readonly cell: string; readonly extraRemovedOrMoved: string[] }> = [];
    for (const cell of mutating) {
      const before = parseTreeEntries(dumpTree(seedForCell(cell)));
      const fs = seedForCell(cell);
      await new Shell({ cwd: '/t', fileSystem: fs }).run(cell.command);
      const afterRifty = parseTreeEntries(dumpTree(fs));
      const afterBash = parseTreeEntries(cell.tree);
      const bashRemovedOrMoved = new Set([...before.keys()].filter((p) => !afterBash.has(p)));
      const extraRemovedOrMoved = [...before.keys()].filter(
        (p) => !afterRifty.has(p) && !bashRemovedOrMoved.has(p),
      );
      if (extraRemovedOrMoved.length > 0) {
        violations.push({ cell: cellKey(cell), extraRemovedOrMoved });
      }
    }
    expect(violations).toEqual([]);
  });
});
