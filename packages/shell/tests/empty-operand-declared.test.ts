/**
 * Declared: the empty operand (`rm -rf ""`, `ls ""`, …). GNU coreutils names nothing by it
 * (`No such file or directory`, the tree untouched; `rm -f ""` exit 0); rifty's sh reads it as the
 * cwd: `rm -rf ""` / `rm -r ""` remove the cwd itself, the rest act on it (`rm -f ""` exit 1). Same on main: the shell's
 * commands resolve their operands themselves, not through the vfs reading (backlog
 * shell/empty-operand-names-cwd). Pinned both ways: GNU's rows measured live (bash in a temp dir),
 * rifty's as they are — either changing reds the row.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const COMMANDS = [
  'rm -rf ""',
  'rm -r ""',
  'rm -f ""',
  'ls ""',
  'touch ""',
  'cp f ""',
  'mv f ""',
  'mkdir -p ""',
];

interface Row {
  readonly ok: boolean;
  readonly tree: string;
}

function linux(command: string): Row {
  const dir = mkdtempSync(join(tmpdir(), 'empty-operand-'));
  try {
    mkdirSync(join(dir, 'd'));
    writeFileSync(join(dir, 'f'), 'f');
    const got = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    });
    return { ok: got.status === 0, tree: readdirSync(dir).sort().join(' ') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function rifty(command: string): Promise<Row> {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/d', { recursive: true });
  fs.writeFileSync('/t/f', new TextEncoder().encode('f'));
  const got = await new Shell({ cwd: '/t', fileSystem: fs }).run(command);
  const tree = fs.existsSync('/t')
    ? fs
        .readdirSync('/t')
        .map((e) => e.name)
        .sort()
        .join(' ')
    : 'GONE';
  return { ok: got.exitCode === 0, tree };
}

describe('declared: the empty operand names the cwd in rifty sh, nothing in GNU coreutils', () => {
  it(COMMANDS.join(', '), async () => {
    const rows = async (run: (c: string) => Row | Promise<Row>) =>
      Object.fromEntries(await Promise.all(COMMANDS.map(async (c) => [c, await run(c)] as const)));
    expect(await rows(linux)).toEqual({
      'rm -rf ""': { ok: true, tree: 'd f' },
      'rm -r ""': { ok: false, tree: 'd f' },
      'rm -f ""': { ok: true, tree: 'd f' },
      'ls ""': { ok: false, tree: 'd f' },
      'touch ""': { ok: false, tree: 'd f' },
      'cp f ""': { ok: false, tree: 'd f' },
      'mv f ""': { ok: false, tree: 'd f' },
      'mkdir -p ""': { ok: false, tree: 'd f' },
    });
    expect(await rows(rifty)).toEqual({
      'rm -rf ""': { ok: true, tree: 'GONE' },
      'rm -r ""': { ok: true, tree: 'GONE' },
      'rm -f ""': { ok: false, tree: 'd f' },
      'ls ""': { ok: true, tree: 'd f' },
      'touch ""': { ok: true, tree: 'd f' },
      'cp f ""': { ok: true, tree: 'd f' },
      'mv f ""': { ok: true, tree: 'd f' },
      'mkdir -p ""': { ok: true, tree: 'd f' },
    });
  });
});
