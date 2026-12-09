/**
 * A trailing `/` or final `.` on a reader's operand asks for a directory there, the final link
 * followed (path_resolution(7)), generated: link kinds × shapes × every shell reader of a file.
 * Probed on WSL Linux 2026-12-09 (bash 5.2, GNU coreutils 9.4, findutils 4.9) over the same tree:
 * `cat dir/` "Is a directory", `cat f/` / `cat tofile/.` "Not a directory", `cat dangling/`
 * ENOENT, `cat loop/` ELOOP, `find dir/ -name s` prints `dir/s`. The expected errno is the link
 * view's own for `<path>/.` (its final `/.` states that walk).
 *
 *   /t/f "top"  /t/deep/sub/s "s"  dir -> deep/sub  chain -> dir  abs -> /t/deep/sub
 *   dangling -> nope  loop -> loop  tofile -> f
 */

import { VfsError } from '@riftydev/vfs';
import { type LinkResolvingFsSync, MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { strerror } from '../src/commands/_shared.ts';
import { Shell } from '../src/index.ts';

const enc = new TextEncoder();

const NAMES = ['dir', 'chain', 'abs', 'dangling', 'loop', 'tofile', 'f', 'nothere'] as const;
const SHAPES = ['L/', 'L/.', '/t/L/./'] as const;

function tree(): { view: LinkResolvingFsSync; sh: Shell } {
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
  return { view: linkView(fs), sh: new Shell({ cwd: '/t', fileSystem: fs }) };
}

/** The view's errno for a directory asked for at `/t/<name>`, or null: one is there. */
function demand(view: LinkResolvingFsSync, name: string): string | null {
  try {
    view.statSync(`/t/${name}/.`);
    return null;
  } catch (error) {
    if (error instanceof VfsError) return error.code;
    throw error;
  }
}

const readers: ReadonlyArray<[string, (p: string) => string]> = [
  ['cat', (p) => `cat ${p}`],
  ['head', (p) => `head -n 1 ${p}`],
  ['tail', (p) => `tail -n 1 ${p}`],
  ['wc', (p) => `wc -c ${p}`],
  ['grep', (p) => `grep . ${p}`],
  ['< redirect', (p) => `cat < ${p}`],
];

describe('a reader of `name/` wants a directory there, the link followed', () => {
  for (const name of NAMES)
    for (const shape of SHAPES)
      for (const [reader, line] of readers) {
        const p = shape.replace('L', name);
        it(`${reader} ${p}`, async () => {
          const { view, sh } = tree();
          const code = demand(view, name) ?? 'EISDIR';
          const got = await sh.run(line(p));
          expect(got.exitCode).not.toBe(0);
          // GNU wc prints the count it got (0) after a read error.
          expect(got.stdout).toBe(reader === 'wc' && code === 'EISDIR' ? `0 ${p}\n` : '');
          expect(got.stderr).toContain(strerror(new VfsError(code as never, '')));
        });
      }
});

/** A walker's start `p` and the line it prints for `s` in it (GNU: the start as given, joined). */
const walkers: ReadonlyArray<[string, (p: string) => string, (p: string) => string]> = [
  ['find', (p) => `find ${p} -name s`, (p) => `${p.endsWith('/') ? p : `${p}/`}s\n`],
  ['grep -r', (p) => `grep -r . ${p}`, (p) => `${p.endsWith('/') ? p : `${p}/`}s:s\n`],
];

describe('a walker started at `name/` starts at the directory the link names', () => {
  for (const name of NAMES)
    for (const shape of SHAPES)
      for (const [walker, line, printed] of walkers) {
        const p = shape.replace('L', name);
        it(`${walker} ${p}`, async () => {
          const { view, sh } = tree();
          const code = demand(view, name);
          const got = await sh.run(line(p));
          if (code === null)
            expect([got.exitCode, got.stdout, got.stderr]).toEqual([0, printed(p), '']);
          else {
            expect(got.stdout).toBe('');
            expect(got.stderr).toContain(strerror(new VfsError(code as never, '')));
          }
        });
      }
});
