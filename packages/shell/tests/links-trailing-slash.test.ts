/**
 * A trailing `/` or final `.` asks for a directory there, the final link followed
 * (path_resolution(7)), generated: every shell reader, walker, writer, remover and mover × link kind
 * × shape, each cell on a fresh tree, against GNU bash/coreutils as recorded
 * (`fixtures/links-trailing-slash/linux.json`, `capture.mjs`): exit status ok or not, stdout, the
 * strerror text in stderr, the tree after. Cells rifty answers otherwise are declared with
 * rifty's row (`rifty-declared.json`; backlog vfs/one-path-walk-for-consumers): pinned both ways,
 * a fix reds its row.
 *
 *   /t/f "top"  /t/deep/sub/s "s"  dir -> deep/sub  chain -> dir  abs -> /t/deep/sub
 *   dangling -> nope  loop -> loop  tofile -> f
 */

import { readFileSync } from 'node:fs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

interface Row {
  readonly ok: boolean;
  readonly stdout: string;
  readonly errno: string;
  readonly tree: string;
}
interface Cell extends Row {
  readonly cmd: string;
  readonly command: string;
}

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/links-trailing-slash/${name}`, import.meta.url), 'utf8'),
  );
const linux = (fixture('linux.json') as { cells: readonly Cell[] }).cells;
const declared = (fixture('rifty-declared.json') as { cells: Record<string, Row> }).cells;

const ERRNO = [
  'Is a directory',
  'Not a directory',
  'No such file or directory',
  'Too many levels of symbolic links',
  'File exists',
  'Directory not empty',
  'Device or resource busy',
  'Invalid argument',
];
const enc = new TextEncoder();
const dec = new TextDecoder();

function tree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/deep/sub', { recursive: true });
  fs.writeFileSync('/t/f', enc.encode('top\n'));
  fs.writeFileSync('/t/deep/sub/s', enc.encode('s\n'));
  fs.symlinkSync('deep/sub', '/t/dir');
  fs.symlinkSync('dir', '/t/chain');
  fs.symlinkSync('/t/deep/sub', '/t/abs');
  fs.symlinkSync('nope', '/t/dangling');
  fs.symlinkSync('loop', '/t/loop');
  fs.symlinkSync('f', '/t/tofile');
  return fs;
}

/** `capture.mjs`'s dump: kinds, link targets, contents, sorted. */
function dump(fs: MemoryFsSync): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const s = fs.lstatSync(p);
    if (s.isSymbolicLink === true) out.push(`${n}@${fs.readlinkSync(p)}`);
    else if (s.isDirectory) {
      out.push(`${n}/`);
      for (const c of fs
        .readdirSync(p)
        .map((e) => e.name)
        .sort())
        walk(`${p}/${c}`, `${n}/${c}`);
    } else out.push(`${n}=${JSON.stringify(dec.decode(fs.readFileBytesSync(p)))}`);
  };
  for (const c of fs
    .readdirSync('/t')
    .map((e) => e.name)
    .sort())
    walk(`/t/${c}`, c);
  return out.join(' ');
}

describe('`name/` and `name/.` operands: rifty as GNU bash/coreutils, or declared', () => {
  for (const cell of linux) {
    const id = `${cell.cmd} | ${cell.command}`;
    it(id, async () => {
      const fs = tree();
      const got = await new Shell({ cwd: '/t', fileSystem: fs }).run(cell.command);
      const errno = ERRNO.find((e) => got.stderr.includes(e)) ?? (got.stderr === '' ? '' : 'other');
      const row: Row = { ok: got.exitCode === 0, stdout: got.stdout, errno, tree: dump(fs) };
      const pin = declared[id];
      if (pin !== undefined) {
        expect(row).toEqual(pin);
        // Still not Linux's answer: else the declaration is stale.
        expect(sameAsLinux(pin, cell)).toBe(false);
      } else
        expect(row).toEqual({
          ok: cell.ok,
          stdout: cell.stdout,
          // A message with no strerror text (`cp: -r not specified`): its wording is not compared.
          errno: cell.errno === 'other' ? errno : cell.errno,
          tree: cell.tree,
        });
    });
  }
});

function sameAsLinux(row: Row, cell: Cell): boolean {
  return (
    row.ok === cell.ok &&
    row.stdout === cell.stdout &&
    row.tree === cell.tree &&
    (cell.errno === 'other' || row.errno === cell.errno)
  );
}

/**
 * Link bodies naming a directory (`lfs -> f/`, `ldd -> ghost/`), `>` and `>>` × `{L, L/, L/.}`:
 * captured live on GNU bash 5.2.21 (`linuxCode`) and pinned at main's shell answer (`riftyCode`,
 * `walkPath` drops `/.`, store/view errors surface as VFS code names rather than strerror). Kept
 * pinned both ways so moving the shell onto vfs `create` (`vfs/one-path-walk-for-consumers`) turns
 * the 8 differing cells deliberately without regressing the 4 already matching bash (`L/.`).
 */
const LINK_BODY_REDIRECTS: readonly {
  readonly command: string;
  readonly linuxCode: string;
  readonly riftyCode: string;
}[] = [
  { command: 'echo x > lfs', linuxCode: 'EISDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x > lfs/', linuxCode: 'EISDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x > lfs/.', linuxCode: 'ENOTDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x > ldd', linuxCode: 'EISDIR', riftyCode: 'ENOENT' },
  { command: 'echo x > ldd/', linuxCode: 'EISDIR', riftyCode: 'ENOENT' },
  { command: 'echo x > ldd/.', linuxCode: 'ENOENT', riftyCode: 'ENOENT' },
  { command: 'echo x >> lfs', linuxCode: 'EISDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x >> lfs/', linuxCode: 'EISDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x >> lfs/.', linuxCode: 'ENOTDIR', riftyCode: 'ENOTDIR' },
  { command: 'echo x >> ldd', linuxCode: 'EISDIR', riftyCode: 'ENOENT' },
  { command: 'echo x >> ldd/', linuxCode: 'EISDIR', riftyCode: 'ENOENT' },
  { command: 'echo x >> ldd/.', linuxCode: 'ENOENT', riftyCode: 'ENOENT' },
];
const VFS_CODES = ['EISDIR', 'ENOTDIR', 'ENOENT', 'ELOOP', 'EEXIST', 'EINVAL'] as const;
const CODE_BY_STRERROR: Record<string, string> = {
  'Is a directory': 'EISDIR',
  'Not a directory': 'ENOTDIR',
  'No such file or directory': 'ENOENT',
};

describe('link body naming a directory (`>` and `>>`): pinned to main until shell moves to vfs create', () => {
  for (const row of LINK_BODY_REDIRECTS) {
    it(row.command, async () => {
      const fs = new MemoryFsSync();
      fs.mkdirSync('/t/d', { recursive: true });
      fs.writeFileSync('/t/f', enc.encode('top\n'));
      fs.symlinkSync('f/', '/t/lfs');
      fs.symlinkSync('ghost/', '/t/ldd');
      const got = await new Shell({ cwd: '/t', fileSystem: fs }).run(row.command);
      expect(got.exitCode).not.toBe(0);
      expect(got.stdout).toBe('');
      const strerror = ERRNO.find((e) => got.stderr.includes(e));
      const actualCode =
        (strerror !== undefined ? CODE_BY_STRERROR[strerror] : undefined) ??
        VFS_CODES.find((c) => got.stderr.includes(c)) ??
        'other';
      expect(actualCode).toBe(row.riftyCode);
      expect(dump(fs)).toBe('d/ f="top\\n" ldd@ghost/ lfs@f/');
    });
  }
});
