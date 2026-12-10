/**
 * The empty operand names nothing (path_resolution(7): `ENOENT`), in every shell command and
 * construct that takes a path: each cell against GNU bash 5.2 / coreutils 9.4 / grep / findutils,
 * measured live (bash in a temp dir, `LC_ALL=C`): exit status, stdout, stderr, the tree after.
 * GNU's own per-command answers stay theirs (`rm -f ""` 0, `wc` its zero-length check, `cd ""` no
 * error, `cp -r d ""`/`mv f ""` reading the destination as `.`). Cells rifty answers otherwise are
 * declared with rifty's row and the reason: pinned both ways, a fix reds its row.
 *
 *   /t/d/g "g"  /t/f "f"
 */

import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const CELLS = [
  'rm ""',
  'rm -f ""',
  'rm -r ""',
  'rm -rf ""',
  'rm "" f',
  'rm -rf "" d',
  'ls ""',
  'ls -l ""',
  'ls -a ""',
  'ls "" d',
  'touch ""',
  'touch "" g',
  'cp f ""',
  'cp "" x',
  'cp -r "" x',
  'cp -r d ""',
  'cp f d ""',
  'cp "" f d',
  'mv f ""',
  'mv "" x',
  'mv d ""',
  'mv f d ""',
  'mv "" f d',
  'mkdir ""',
  'mkdir -p ""',
  'mkdir "" n',
  'cat ""',
  'cat f ""',
  'head ""',
  'tail ""',
  'wc ""',
  'wc -l ""',
  'wc f ""',
  'grep x ""',
  'grep -r x ""',
  'grep f f ""',
  'find ""',
  'find "" -name f',
  'find "" d',
  'realpath ""',
  'realpath f ""',
  'cd "" && pwd',
  'echo x > ""',
  'echo x >> ""',
  'cat < ""',
  '""',
  '"" x',
  'which ""',
];

interface Row {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: string;
}

/** Rifty's row where it is not GNU's, with why. */
const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {};

/** Kinds, contents, sorted: `d/ d/g="g" f="f"`; `GONE` when the cwd itself is. */
function dump(
  read: (p: string) => { dir: boolean; children: () => string[]; text: () => string },
  root: string,
): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const e = read(p);
    if (!e.dir) {
      out.push(`${n}=${JSON.stringify(e.text())}`);
      return;
    }
    out.push(`${n}/`);
    for (const c of e.children().sort()) walk(`${p}/${c}`, `${n}/${c}`);
  };
  for (const c of read(root).children().sort()) walk(`${root}/${c}`, c);
  return out.join(' ');
}

function linux(command: string): Row {
  const dir = mkdtempSync(join(tmpdir(), 'empty-operand-'));
  try {
    mkdirSync(join(dir, 'd'));
    writeFileSync(join(dir, 'd', 'g'), 'g');
    writeFileSync(join(dir, 'f'), 'f');
    const got = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
    });
    const tree = dump(
      (p) => ({
        dir: lstatSync(p).isDirectory(),
        children: () => readdirSync(p),
        text: () => readFileSync(p, 'utf8'),
      }),
      dir,
    );
    return {
      exit: got.status,
      stdout: got.stdout.replaceAll(dir, '/t'),
      // The shell's own diagnostics name no `bash: line N:` (rifty runs no script file).
      stderr: got.stderr.replaceAll('bash: line 1: ', ''),
      tree,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const dec = new TextDecoder();

async function rifty(command: string): Promise<Row> {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/d', { recursive: true });
  fs.writeFileSync('/t/d/g', new TextEncoder().encode('g'));
  fs.writeFileSync('/t/f', new TextEncoder().encode('f'));
  const got = await new Shell({ cwd: '/t', fileSystem: fs }).run(command);
  const tree = fs.existsSync('/t')
    ? dump(
        (p) => ({
          dir: fs.lstatSync(p).isDirectory,
          children: () => fs.readdirSync(p).map((e) => e.name),
          text: () => dec.decode(fs.readFileBytesSync(p)),
        }),
        '/t',
      )
    : 'GONE';
  return { exit: got.exitCode, stdout: got.stdout, stderr: got.stderr, tree };
}

describe('the empty operand names nothing: rifty sh as GNU bash/coreutils, or declared', () => {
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
