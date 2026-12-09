/**
 * `..` after a link (ADR-0596), generated: path shapes × link kinds × every shell consumer of a
 * user path. Linux takes such a `..` physically (after the link): the expected answer is the VFS
 * link view's own (`LinkResolvingFsSync`), which states Linux's walk. Probed on WSL Linux
 * 2026-12-09 (bash 5.2, GNU coreutils 9.4) over the same tree: `cat link/../f` reads `deep/f`,
 * `echo x > link/../r` writes `deep/r`, `cd link/..` stays lexical (bash logical PWD) but
 * `cd dangling/..` / `loop/..` / `f/..` fail with the walk's errno.
 *
 *   /t/f "top"  /t/deep/f "deep"  /t/deep/sub/  dir -> deep/sub  chain -> dir
 *   abs -> /t/deep/sub  dangling -> nope  loop -> loop  tofile -> f
 */

import { VfsError } from '@riftydev/vfs';
import { type LinkResolvingFsSync, MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { strerror } from '../src/commands/_shared.ts';
import { Shell } from '../src/index.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

const LINKS = ['dir', 'chain', 'abs', 'dangling', 'loop', 'tofile'] as const;
/** How the operand is written, `L` the link, `N` the name after its `..`. */
const SHAPES = ['L/../N', '/t/L/../N', './L/./../N'] as const;

function tree(): { fs: MemoryFsSync; view: LinkResolvingFsSync; sh: Shell } {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/deep/sub', { recursive: true });
  fs.writeFileSync('/t/f', enc.encode('top\n'));
  fs.writeFileSync('/t/deep/f', enc.encode('deep\n'));
  fs.writeFileSync('/t/victim', enc.encode('top victim\n'));
  fs.writeFileSync('/t/deep/victim', enc.encode('deep victim\n'));
  fs.writeFileSync('/t/src', enc.encode('src\n'));
  fs.symlinkSync('deep/sub', '/t/dir');
  fs.symlinkSync('dir', '/t/chain');
  fs.symlinkSync('/t/deep/sub', '/t/abs');
  fs.symlinkSync('nope', '/t/dangling');
  fs.symlinkSync('loop', '/t/loop');
  fs.symlinkSync('f', '/t/tofile');
  return { fs, view: linkView(fs), sh: new Shell({ cwd: '/t', fileSystem: fs }) };
}

const operand = (shape: string, link: string, name: string): string =>
  shape.replace('L', link).replace('N', name);
const absolute = (link: string, name: string): string => `/t/${link}/../${name}`;

/** The view's answer for `path`: the value, or the errno of its walk. */
function expected<T>(call: () => T): { value: T } | { code: string } {
  try {
    return { value: call() };
  } catch (error) {
    if (error instanceof VfsError) return { code: error.code };
    throw error;
  }
}

/** A reader's command and its stdout for the file's text `t` read through `p`. */
const readers: ReadonlyArray<[string, (p: string) => string, (t: string, p: string) => string]> = [
  ['cat', (p) => `cat ${p}`, (t) => t],
  ['head', (p) => `head -n 1 ${p}`, (t) => t],
  ['tail', (p) => `tail -n 1 ${p}`, (t) => t],
  ['wc', (p) => `wc -c ${p}`, (t, p) => `${t.length} ${p}\n`],
  ['grep', (p) => `grep . ${p}`, (t) => t],
  ['< redirect', (p) => `cat < ${p}`, (t) => t],
];

describe('readers take `..` after a link physically', () => {
  for (const link of LINKS)
    for (const shape of SHAPES)
      for (const [name, line, stdout] of readers)
        it(`${name} ${operand(shape, link, 'f')}`, async () => {
          const { view, sh } = tree();
          const want = expected(() => dec.decode(view.readFileBytesSync(absolute(link, 'f'))));
          const got = await sh.run(line(operand(shape, link, 'f')));
          if ('value' in want) {
            expect([got.exitCode, got.stderr]).toEqual([0, '']);
            expect(got.stdout).toBe(stdout(want.value, operand(shape, link, 'f')));
          } else {
            expect(got.exitCode).not.toBe(0);
            expect(got.stdout).toBe('');
            expect(got.stderr).toContain(strerror(new VfsError(want.code as never, '')));
          }
        });
});

/** A writer's command and where its result must land (the view's canonical, final link followed). */
const writers: ReadonlyArray<[string, (p: string) => string, string]> = [
  ['> redirect', (p) => `echo out > ${p}`, 'out\n'],
  ['>> redirect', (p) => `echo out >> ${p}`, 'out\n'],
  ['touch', (p) => `touch ${p}`, ''],
  ['cp dst', (p) => `cp src ${p}`, 'src\n'],
  ['mv dst', (p) => `mv src ${p}`, 'src\n'],
  ['mkdir', (p) => `mkdir ${p}`, '<dir>'],
];

describe('writers land where the view puts `..` after a link', () => {
  for (const link of LINKS)
    for (const shape of SHAPES)
      for (const [name, line, content] of writers)
        it(`${name} ${operand(shape, link, 'new')}`, async () => {
          const { view, sh } = tree();
          const want = expected(() => view.canonical(absolute(link, 'new'), true));
          const got = await sh.run(line(operand(shape, link, 'new')));
          expect(view.existsSync('/t/new')).toBe(false);
          if ('value' in want) {
            expect([got.exitCode, got.stderr]).toEqual([0, '']);
            if (content === '<dir>') expect(view.statSync(want.value).isDirectory).toBe(true);
            else expect(dec.decode(view.readFileBytesSync(want.value))).toBe(content);
          } else {
            expect(got.exitCode).not.toBe(0);
            // A redirect failure is the shell's loud EREDIRECT line, carrying the errno.
            const text = name.endsWith('redirect')
              ? want.code
              : strerror(new VfsError(want.code as never, ''));
            expect(got.stderr).toContain(text);
          }
        });
});

describe('readers of a source take `..` after a link physically', () => {
  for (const link of LINKS)
    for (const shape of SHAPES)
      for (const [name, line] of [
        ['cp src', (p: string) => `cp ${p} /t/copy`],
        ['mv src', (p: string) => `mv ${p} /t/copy`],
      ] as const)
        it(`${name} ${operand(shape, link, 'victim')}`, async () => {
          const { view, sh } = tree();
          const want = expected(() => dec.decode(view.readFileBytesSync(absolute(link, 'victim'))));
          const got = await sh.run(line(operand(shape, link, 'victim')));
          if ('value' in want) {
            expect([got.exitCode, got.stderr]).toEqual([0, '']);
            expect(dec.decode(view.readFileBytesSync('/t/copy'))).toBe(want.value);
            expect(dec.decode(view.readFileBytesSync('/t/victim'))).toBe('top victim\n');
          } else {
            expect(got.exitCode).not.toBe(0);
            expect(got.stderr).toContain(strerror(new VfsError(want.code as never, '')));
            expect(view.existsSync('/t/copy')).toBe(false);
          }
        });
});

describe('rm / ls / find / glob / completion take `..` after a link physically', () => {
  for (const link of LINKS)
    for (const shape of SHAPES) {
      for (const flag of ['', '-f '])
        it(`rm ${flag}${operand(shape, link, 'victim')}`, async () => {
          const { view, sh } = tree();
          const want = expected(() => view.canonical(absolute(link, 'victim'), false));
          const got = await sh.run(`rm ${flag}${operand(shape, link, 'victim')}`);
          expect(dec.decode(view.readFileBytesSync('/t/victim'))).toBe('top victim\n');
          if ('value' in want) {
            expect([got.exitCode, got.stderr]).toEqual([0, '']);
            expect(view.existsSync(want.value)).toBe(false);
          } else if (flag !== '' && (want.code === 'ENOENT' || want.code === 'ENOTDIR')) {
            // coreutils `ignorable_missing`: -f ignores a missing operand, not a loop.
            expect([got.exitCode, got.stderr]).toEqual([0, '']);
          } else {
            expect(got.exitCode).toBe(1);
            expect(got.stderr).toBe(
              `rm: cannot remove '${operand(shape, link, 'victim')}': ${strerror(new VfsError(want.code as never, ''))}\n`,
            );
          }
        });

      it(`rm -r ${operand(shape, link, '')} refuses its last name '..' (coreutils remove.c)`, async () => {
        const { view, sh } = tree();
        const dir = operand(shape, link, '').replace(/\/$/, '');
        const want = expected(() => view.statSync(absolute(link, '')).isDirectory);
        const got = await sh.run(`rm -r ${dir}`);
        expect(got.exitCode).toBe(1);
        expect(view.readdirSync('/t').length).toBe(10);
        expect(view.readdirSync('/t/deep').length).toBe(3);
        expect(got.stderr).toBe(
          'value' in want
            ? `rm: refusing to remove '.' or '..' directory: skipping '${dir}'\n`
            : `rm: cannot remove '${dir}': ${strerror(new VfsError(want.code as never, ''))}\n`,
        );
      });

      it(`ls / find ${operand(shape, link, '')}`, async () => {
        const { view, sh } = tree();
        const dir = operand(shape, link, '');
        const want = expected(() => view.readdirSync(absolute(link, '')).map((d) => d.name));
        const ls = await sh.run(`ls ${dir}`);
        const find = await sh.run(`find ${dir} -maxdepth 1 -name f`);
        if ('value' in want) {
          expect(ls.stdout).toBe(`${want.value.sort().join('\n')}\n`);
          expect(find.stdout).toBe(`${dir.endsWith('/') ? dir : `${dir}/`}f\n`);
        } else {
          for (const got of [ls, find]) {
            expect(got.exitCode).not.toBe(0);
            expect(got.stderr).toContain(strerror(new VfsError(want.code as never, '')));
          }
        }
      });

      it(`glob / completion ${operand(shape, link, '')}`, async () => {
        const { view, sh } = tree();
        const dir = operand(shape, link, '');
        const want = expected(() => view.readdirSync(absolute(link, '')).map((d) => d.name));
        const glob = await sh.run(`echo ${dir}v*`);
        const line = `cat ${dir}vi`;
        const completion = sh.complete(line, line.length);
        if ('value' in want) {
          expect(glob.stdout).toBe(`${dir}victim\n`);
          expect(completion?.items.map((i) => i.display)).toEqual(['victim']);
        } else {
          expect(glob.stdout).toBe(`${dir}v*\n`);
          expect(completion).toBeNull();
        }
      });
    }
});

describe('cd keeps the logical PWD (bash), each `..` checked on the walk', () => {
  for (const link of LINKS)
    it(`cd ${link}/..`, async () => {
      const { view, sh } = tree();
      const want = expected(() => view.statSync(`/t/${link}`).isDirectory);
      const got = await sh.run(`cd ${link}/..`);
      if ('value' in want && want.value) {
        expect([got.exitCode, got.stderr, sh.cwd]).toEqual([0, '', '/t']);
      } else {
        const code = 'code' in want ? want.code : 'ENOTDIR';
        expect([got.exitCode, got.stderr, sh.cwd]).toEqual([
          1,
          `cd: ${link}/..: ${strerror(new VfsError(code as never, ''))}\n`,
          '/t',
        ]);
      }
    });

  it('a relative path from a logical PWD through a link climbs physically (cat ../f)', async () => {
    const { sh } = tree();
    await sh.run('cd dir');
    expect(sh.cwd).toBe('/t/dir');
    expect((await sh.run('cat ../f')).stdout).toBe('deep\n');
    await sh.run('cd ..');
    expect(sh.cwd).toBe('/t');
  });
});
