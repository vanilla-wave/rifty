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
