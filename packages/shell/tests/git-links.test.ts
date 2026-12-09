/**
 * `git` over symbolic links (ADR-0596) through a real Shell over an injected raw store. Expected
 * answers probed on WSL Linux 2026-12-09 with git 2.43: `ln -s nope dangling; git add dangling;
 * git status --porcelain` → `A  dangling`; the commit's tree holds
 * `120000 blob f86c025901f56af16ab6b0c4f0ba6961b90a33d9 dangling` (blob = the target).
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const ENV: Record<string, string> = {
  GIT_AUTHOR_NAME: 'rifty',
  GIT_AUTHOR_EMAIL: 'rifty@localhost',
  GIT_AUTHOR_DATE: '1600000000',
  GIT_COMMITTER_NAME: 'rifty',
  GIT_COMMITTER_EMAIL: 'rifty@localhost',
  GIT_COMMITTER_DATE: '1600000000',
};

function repo(): { fs: MemoryFsSync; sh: Shell } {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/repo', {});
  return { fs, sh: new Shell({ cwd: '/repo', env: ENV, fileSystem: fs }) };
}

describe('git add over links', () => {
  it('adds a dangling link as the link (mode 120000, blob = target)', async () => {
    const { fs, sh } = repo();
    expect((await sh.run('git init')).exitCode).toBe(0);
    fs.symlinkSync('nope', '/repo/dangling');
    const add = await sh.run('git add dangling');
    expect([add.exitCode, add.stderr]).toEqual([0, '']);
    expect((await sh.run('git status --porcelain')).stdout).toBe('A  dangling\n');
    expect((await sh.run('git commit -m x')).exitCode).toBe(0);
    expect((await sh.run('git status --porcelain')).stdout).toBe('');
  });
});

/**
 * `git revert` restores each entry as the parent's tree holds it — a link as a link, an executable
 * as one — probed with git 2.43: deleting `l -> f`, `dangling -> nope`, `x` (100755) and reverting
 * gives back `120000 l`, `120000 dangling`, `100755 x`; reverting `ln -sf other l` reads `f` again;
 * reverting the add of a link removes it.
 */
describe('git revert over links and modes', () => {
  async function based(): Promise<{ fs: MemoryFsSync; sh: Shell }> {
    const { fs, sh } = repo();
    expect((await sh.run('git init')).exitCode).toBe(0);
    fs.writeFileSync('/repo/f', new TextEncoder().encode('t\n'));
    fs.symlinkSync('f', '/repo/l');
    fs.symlinkSync('nope', '/repo/dangling');
    fs.writeFileSync('/repo/x', new TextEncoder().encode('#!/bin/sh\n'));
    fs.chmodSync('/repo/x', 0o755);
    for (const p of ['f', 'l', 'dangling', 'x'])
      expect((await sh.run(`git add ${p}`)).exitCode).toBe(0);
    expect((await sh.run('git commit -m base')).exitCode).toBe(0);
    return { fs, sh };
  }
  const tree = async (sh: Shell): Promise<string> =>
    (await sh.run('git ls-tree HEAD')).stdout.replace(/ blob [0-9a-f]{40}/g, '');

  it('a deleted link, dangling link and executable come back as they were', async () => {
    const { fs, sh } = await based();
    const before = await tree(sh);
    for (const p of ['l', 'dangling', 'x']) fs.rmSync(`/repo/${p}`, {});
    for (const p of ['l', 'dangling', 'x'])
      expect((await sh.run(`git rm --cached ${p}`)).exitCode).toBe(0);
    expect((await sh.run('git commit -m del')).exitCode).toBe(0);
    const revert = await sh.run('git revert HEAD');
    expect([revert.exitCode, revert.stderr]).toEqual([0, '']);
    expect(await tree(sh)).toBe(before);
    expect([fs.readlinkSync('/repo/l'), fs.readlinkSync('/repo/dangling')]).toEqual(['f', 'nope']);
    expect((fs.statSync('/repo/x').mode ?? 0) & 0o777).toBe(0o755);
    expect((await sh.run('git status --porcelain')).stdout).toBe('');
  });

  it('a retargeted link points back; an added link is removed', async () => {
    const { fs, sh } = await based();
    fs.rmSync('/repo/l', {});
    fs.symlinkSync('other', '/repo/l');
    expect((await sh.run('git add l')).exitCode).toBe(0);
    expect((await sh.run('git commit -m mod')).exitCode).toBe(0);
    const back = await sh.run('git revert HEAD');
    expect([back.exitCode, back.stderr]).toEqual([0, '']);
    expect(fs.readlinkSync('/repo/l')).toBe('f');
    fs.symlinkSync('nowhere', '/repo/added');
    expect((await sh.run('git add added')).exitCode).toBe(0);
    expect((await sh.run('git commit -m add')).exitCode).toBe(0);
    const gone = await sh.run('git revert HEAD');
    expect([gone.exitCode, gone.stderr]).toEqual([0, '']);
    expect(() => fs.lstatSync('/repo/added')).toThrow();
    expect((await sh.run('git status --porcelain')).stdout).toBe('');
  });
});
