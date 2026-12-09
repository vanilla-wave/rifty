/**
 * Builtins over symbolic links and permission bits (ADR-0596), against a raw
 * MemoryFsSync injected into a real Shell (the Shell gives commands a view that
 * follows links). Expected answers were probed on WSL Linux 2026-12-09 with GNU
 * coreutils 9.4 (ls, cp, rm, touch, realpath), findutils 4.9.0 (/usr/bin/find),
 * grep 3.11 (/usr/bin/grep), umask 0022, over the same tree:
 *
 *   d/f (0755, "hi\n")   d/lf -> f   d/ld -> sub   d/sub/   d/sub/up -> ..   d/dangling -> nope
 *
 * GNU find/grep list in directory order; ours is byte-sorted (walk), so paths
 * are compared in that order.
 */

import { NotImplementedError } from '@riftydev/io';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { walk } from '../src/commands/_walk.ts';
import { find } from '../src/commands/find.ts';
import { permString } from '../src/commands/ls.ts';
import { type BinExecutor, Shell } from '../src/index.ts';
import { makeCtx } from './_ctx.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

function tree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/d/sub', { recursive: true });
  fs.writeFileSync('/d/f', enc.encode('hi\n'), 0o755);
  fs.symlinkSync('f', '/d/lf');
  fs.symlinkSync('sub', '/d/ld');
  fs.symlinkSync('..', '/d/sub/up');
  fs.symlinkSync('nope', '/d/dangling');
  fs.mkdirSync('/out', {});
  return fs;
}

function shell(fs = tree(), execBin?: BinExecutor): { fs: MemoryFsSync; sh: Shell } {
  return { fs, sh: new Shell({ cwd: '/', fileSystem: fs, execBin }) };
}

describe('walk', () => {
  it('yields links as links and never descends one (no loop)', () => {
    const fs = tree();
    const seen = [...walk('/d', { includeDirs: true }, fs)].map(
      (e) => `${e.path}:${e.isSymbolicLink ? 'l' : e.isDirectory ? 'd' : 'f'}`,
    );
    expect(seen).toEqual([
      '/d/dangling:l',
      '/d/f:f',
      '/d/ld:l',
      '/d/lf:l',
      '/d/sub:d',
      '/d/sub/up:l',
    ]);
  });
});

describe('ls', () => {
  it('lists links by name; -l shows type, mode bits, link size and -> target', async () => {
    const { sh } = shell();
    expect((await sh.run('ls d')).stdout).toBe('dangling\nf\nld\nlf\nsub\n');
    const lines = (await sh.run('ls -l d')).stdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^lrwxrwxrwx 1 user user 4 .+ dangling -> nope$/);
    expect(lines[1]).toMatch(/^-rwxr-xr-x 1 user user 3 .+ f$/);
    expect(lines[2]).toMatch(/^lrwxrwxrwx 1 user user 3 .+ ld -> sub$/);
    expect(lines[3]).toMatch(/^lrwxrwxrwx 1 user user 1 .+ lf -> f$/);
    expect(lines[4]).toMatch(/^drwxr-xr-x 1 user user 0 .+ sub$/);
  });

  it('follows a command-line link without -l, lists the link itself with -l', async () => {
    const { sh } = shell();
    expect((await sh.run('ls d/ld')).stdout).toBe('up\n');
    expect((await sh.run('ls d/ld/')).stdout).toBe('up\n');
    expect((await sh.run('ls -l d/ld')).stdout).toMatch(
      /^lrwxrwxrwx 1 user user 3 .+ d\/ld -> sub\n$/,
    );
    const dangling = await sh.run('ls d/dangling');
    expect([dangling.exitCode, dangling.stdout]).toEqual([0, 'd/dangling\n']);
  });

  it('-l renders set-id and sticky bits as s/S and t/T', () => {
    expect(permString(0o4755)).toBe('rwsr-xr-x');
    expect(permString(0o2644)).toBe('rw-r-Sr--');
    expect(permString(0o1777)).toBe('rwxrwxrwt');
    expect(permString(0o1754)).toBe('rwxr-xr-T');
  });

  it('--color uses GNU built-in classes: ln, ex, su, sg, di, tw, ow, st', async () => {
    const { fs, sh } = shell();
    fs.mkdirSync('/c', {});
    for (const [name, mode] of [
      ['tw', 0o1777],
      ['ow', 0o777],
      ['st', 0o1755],
    ] as const) {
      fs.mkdirSync(`/c/${name}`, { mode });
    }
    for (const [name, mode] of [
      ['su', 0o4755],
      ['sg', 0o2755],
      ['ex', 0o744],
      ['nx', 0o644],
    ] as const) {
      fs.writeFileSync(`/c/${name}`, new Uint8Array(), mode);
    }
    const E = '\x1b[';
    expect((await sh.run('ls --color=always d')).stdout).toBe(
      `${E}1;36mdangling${E}0m\n${E}1;32mf${E}0m\n${E}1;36mld${E}0m\n${E}1;36mlf${E}0m\n${E}1;34msub${E}0m\n`,
    );
    expect((await sh.run('ls --color=always c')).stdout).toBe(
      `${E}1;32mex${E}0m\nnx\n${E}34;42mow${E}0m\n${E}30;43msg${E}0m\n${E}37;44mst${E}0m\n` +
        `${E}37;41msu${E}0m\n${E}30;42mtw${E}0m\n`,
    );
  });
});

describe('find', () => {
  it('lists links without descending them; -type l / -type f split them', async () => {
    const { sh } = shell();
    expect((await sh.run('find d')).stdout).toBe(
      'd\nd/dangling\nd/f\nd/ld\nd/lf\nd/sub\nd/sub/up\n',
    );
    expect((await sh.run('find d -type l')).stdout).toBe('d/dangling\nd/ld\nd/lf\nd/sub/up\n');
    expect((await sh.run('find d -type f')).stdout).toBe('d/f\n');
  });

  it('a link start path is the link itself unless written with a trailing slash', async () => {
    const { sh } = shell();
    expect((await sh.run('find d/ld')).stdout).toBe('d/ld\n');
    expect((await sh.run('find d/ld/')).stdout).toBe('d/ld/\nd/ld/up\n');
    expect((await sh.run('find -P d -type f')).stdout).toBe('d/f\n');
  });

  it('-L / -H (follow) refuse by name', async () => {
    const { sh } = shell();
    const r = await sh.run('find -L d');
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toContain('shell.find.-L');
    expect((await sh.run('find -H d')).stderr).toContain('shell.find.-H');
    await expect(find(['-L', '/d'], makeCtx().ctx)).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('grep', () => {
  it('-r skips links in the tree but follows a command-line one', async () => {
    const { sh } = shell();
    const r = await sh.run('grep -r hi d');
    expect([r.exitCode, r.stdout, r.stderr]).toEqual([0, 'd/f:hi\n', '']);
    const viaLink = await sh.run('grep -r . d/ld');
    expect([viaLink.exitCode, viaLink.stdout]).toEqual([1, '']);
  });

  it('-R follows links, warns on a directory loop, reports a dangling one', async () => {
    const { sh } = shell();
    const r = await sh.run('grep -R hi d');
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('d/f:hi\nd/lf:hi\n');
    expect(r.stderr).toBe(
      'grep: d/dangling: No such file or directory\n' +
        'grep: d/ld/up: warning: recursive directory loop\n' +
        'grep: d/sub/up: warning: recursive directory loop\n',
    );
  });
});

describe('cp', () => {
  const modeOf = (fs: MemoryFsSync, p: string): number | undefined => fs.lstatSync(p).mode;

  it('follows a link without -r; -r copies links as links, targets verbatim', async () => {
    const { fs, sh } = shell();
    expect((await sh.run('cp d/lf out/a')).exitCode).toBe(0);
    expect(fs.lstatSync('/out/a').isFile).toBe(true);
    expect(dec.decode(fs.readFileBytesSync('/out/a'))).toBe('hi\n');
    expect((await sh.run('cp -r d/lf out/b')).exitCode).toBe(0);
    expect(fs.readlinkSync('/out/b')).toBe('f');
    expect((await sh.run('cp -R d out/t')).exitCode).toBe(0);
    expect(fs.readlinkSync('/out/t/lf')).toBe('f');
    expect(fs.readlinkSync('/out/t/ld')).toBe('sub');
    expect(fs.readlinkSync('/out/t/dangling')).toBe('nope');
    expect(fs.readlinkSync('/out/t/sub/up')).toBe('..');
    expect(modeOf(fs, '/out/t/f')).toBe(0o755);
  });

  it('refuses a directory link without -r and a dangling link', async () => {
    const { sh } = shell();
    const dir = await sh.run('cp d/ld out/e');
    expect([dir.exitCode, dir.stderr]).toEqual([
      1,
      "cp: -r not specified; omitting directory '/d/ld'\n",
    ]);
    const dangling = await sh.run('cp d/dangling out/g');
    expect([dangling.exitCode, dangling.stderr]).toEqual([
      1,
      "cp: cannot stat '/d/dangling': No such file or directory\n",
    ]);
  });

  it('a new copy gets mode & 0777 & ~umask; an existing file keeps its mode; -p keeps all', async () => {
    const { fs, sh } = shell();
    fs.writeFileSync('/m', enc.encode('x'), 0o4755);
    fs.writeFileSync('/r', enc.encode('x'), 0o640);
    fs.mkdirSync('/dd', { mode: 0o1777 });
    fs.mkdirSync('/dm', { mode: 0o700 });
    fs.writeFileSync('/out/ex', enc.encode('y'), 0o600);
    fs.utimes('/m', 978_307_200_000, 978_307_200_000);
    await sh.run('cp m out/m');
    await sh.run('cp r out/r');
    await sh.run('cp -r dd out/dd');
    await sh.run('cp -r dm out/dm');
    await sh.run('cp m out/ex');
    await sh.run('cp -p m out/mp');
    expect(modeOf(fs, '/out/m')).toBe(0o755);
    expect(modeOf(fs, '/out/r')).toBe(0o640);
    expect(modeOf(fs, '/out/dd')).toBe(0o1755);
    expect(modeOf(fs, '/out/dm')).toBe(0o700);
    expect(modeOf(fs, '/out/ex')).toBe(0o600);
    expect(modeOf(fs, '/out/mp')).toBe(0o4755);
    expect(fs.statSync('/out/mp').mtime).toBe(978_307_200_000);
  });

  it('-rp keeps a link its own times', async () => {
    const { fs, sh } = shell();
    fs.lutimesSync('/d/lf', 1_012_608_000_000, 1_012_608_000_000);
    await sh.run('cp -rp d/lf out/l');
    expect(fs.lstatSync('/out/l').mtime).toBe(1_012_608_000_000);
  });

  it('writes through an existing dst link; refuses a dangling one; -r replaces a file by a link', async () => {
    const { fs, sh } = shell();
    fs.writeFileSync('/out/tgt', enc.encode('c'));
    fs.symlinkSync('tgt', '/out/ldst');
    fs.symlinkSync('nowhere', '/out/dl');
    fs.writeFileSync('/out/plain', enc.encode('p'));
    expect((await sh.run('cp d/f out/ldst')).exitCode).toBe(0);
    expect(fs.readlinkSync('/out/ldst')).toBe('tgt');
    expect(dec.decode(fs.readFileBytesSync('/out/tgt'))).toBe('hi\n');
    const dangling = await sh.run('cp d/f out/dl');
    expect([dangling.exitCode, dangling.stderr]).toEqual([
      1,
      "cp: not writing through dangling symlink '/out/dl'\n",
    ]);
    expect((await sh.run('cp -r d/lf out/plain')).exitCode).toBe(0);
    expect(fs.readlinkSync('/out/plain')).toBe('f');
  });
});

describe('mv / rm / touch / cat / tail', () => {
  it('mv moves the link itself; a link to a directory as target moves into it', async () => {
    const { fs, sh } = shell();
    expect((await sh.run('mv d/lf out/lf')).exitCode).toBe(0);
    expect(fs.readlinkSync('/out/lf')).toBe('f');
    fs.writeFileSync('/z', enc.encode('z'));
    expect((await sh.run('mv z d/ld')).exitCode).toBe(0);
    expect(dec.decode(fs.readFileBytesSync('/d/sub/z'))).toBe('z');
  });

  it('rm removes a link, never what it names; link/ refuses as coreutils does', async () => {
    const { fs, sh } = shell();
    fs.writeFileSync('/d/sub/keep', enc.encode('k'));
    const slash = await sh.run('rm d/ld/');
    expect([slash.exitCode, slash.stderr]).toEqual([
      1,
      "rm: cannot remove 'd/ld/': Is a directory\n",
    ]);
    const slashR = await sh.run('rm -r d/ld/');
    expect([slashR.exitCode, slashR.stderr]).toEqual([
      1,
      "rm: cannot remove 'd/ld/': Not a directory\n",
    ]);
    expect((await sh.run('rm d/ld')).exitCode).toBe(0);
    expect(fs.existsSync('/d/ld')).toBe(false);
    fs.symlinkSync('sub', '/d/ld');
    expect((await sh.run('rm -r d/ld d/dangling')).exitCode).toBe(0);
    expect(fs.readdirSync('/d/sub').map((e) => e.name)).toEqual(['keep', 'up']);
    fs.mkdirSync('/x', {});
    fs.writeFileSync('/x/kept', enc.encode('k'));
    fs.symlinkSync('/x', '/out/lx');
    expect((await sh.run('rm -r out')).exitCode).toBe(0);
    expect(fs.existsSync('/x/kept')).toBe(true);
  });

  it('touch follows: a dangling link creates its target (0644), the link keeps its own mtime', async () => {
    const { fs, sh } = shell();
    fs.lutimesSync('/d/lf', 1000, 1000);
    expect((await sh.run('touch d/dangling d/lf')).exitCode).toBe(0);
    expect(fs.lstatSync('/d/nope').mode).toBe(0o644);
    expect(fs.lstatSync('/d/dangling').isSymbolicLink).toBe(true);
    expect(fs.lstatSync('/d/lf').mtime).toBe(1000);
  });

  it('cat / tail read through a link', async () => {
    const { sh } = shell();
    expect((await sh.run('cat d/lf')).stdout).toBe('hi\n');
    expect((await sh.run('tail -n 1 d/ld/up/lf')).stdout).toBe('hi\n');
    const dangling = await sh.run('cat d/dangling');
    expect(dangling.exitCode).toBe(1);
    expect(dangling.stderr).toBe('cat: d/dangling: No such file or directory\n');
  });
});

describe('realpath', () => {
  it('follows links and takes .. physically', async () => {
    const { fs, sh } = shell();
    fs.mkdirSync('/x/deep/inner', { recursive: true });
    fs.symlinkSync('/x/deep/inner', '/d/lx');
    expect((await sh.run('realpath d/lf d/ld d/lx/..')).stdout).toBe('/d/f\n/d/sub\n/x/deep\n');
    expect((await sh.run('realpath -m d/dangling/x')).stdout).toBe('/d/nope/x\n');
    const dangling = await sh.run('realpath d/dangling');
    expect([dangling.exitCode, dangling.stderr]).toEqual([
      1,
      'realpath: d/dangling: No such file or directory\n',
    ]);
    fs.symlinkSync('loop2', '/d/loop1');
    fs.symlinkSync('loop1', '/d/loop2');
    expect((await sh.run('realpath d/loop1')).stderr).toBe(
      'realpath: d/loop1: Too many levels of symbolic links\n',
    );
  });

  it('a missing directory before .. is an error (no lexical collapse)', async () => {
    const { sh } = shell();
    const r = await sh.run('realpath d/missing/../f');
    expect([r.exitCode, r.stderr]).toEqual([
      1,
      'realpath: d/missing/../f: No such file or directory\n',
    ]);
  });
});

describe('node_modules/.bin link (as npm writes it)', () => {
  function project(): MemoryFsSync {
    const fs = tree();
    fs.mkdirSync('/proj/node_modules/pkg', { recursive: true });
    fs.mkdirSync('/proj/node_modules/.bin', {});
    fs.writeFileSync(
      '/proj/node_modules/pkg/cli.js',
      enc.encode('#!/usr/bin/env node\nconsole.log(1)\n'),
      0o755,
    );
    fs.symlinkSync('../pkg/cli.js', '/proj/node_modules/.bin/mycli');
    fs.symlinkSync('../pkg', '/proj/node_modules/.bin/adir');
    fs.symlinkSync('../gone.js', '/proj/node_modules/.bin/gone');
    return fs;
  }

  it('runs by its own path; the executor reads the script and its real path through the link', async () => {
    // Linux: a PATH hit execs as found — the interpreter's argv[1] is the .bin path; Node takes
    // __filename as the real path (probed: argv[1] .../.bin/mycli, __filename .../pkg/cli.js).
    const calls: string[] = [];
    const execBin: BinExecutor = async (binPath, args, ctx) => {
      const fs = ctx.fileSystem!;
      calls.push(
        binPath,
        fs.realpathSync(binPath),
        dec.decode(fs.readFileBytesSync(binPath)),
        ...args,
      );
      return 0;
    };
    const { sh } = shell(project(), execBin);
    await sh.run('cd /proj');
    expect((await sh.run('mycli --x')).exitCode).toBe(0);
    expect(calls).toEqual([
      '/proj/node_modules/.bin/mycli',
      '/proj/node_modules/pkg/cli.js',
      '#!/usr/bin/env node\nconsole.log(1)\n',
      '--x',
    ]);
    expect((await sh.run('which mycli')).stdout).toBe('/proj/node_modules/.bin/mycli\n');
    expect(sh.commandNames()).toContain('mycli');
    expect(sh.commandNames()).not.toContain('adir');
    expect(sh.commandNames()).not.toContain('gone');
    expect((await sh.run('gone')).exitCode).toBe(127);
  });
});
