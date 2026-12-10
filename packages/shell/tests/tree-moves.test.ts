/**
 * Tree consumers carry every entry kind (ADR-0596), generated: entry kinds × consumers (`mv`,
 * `cp -rp`, `git mv`). The moved / copied entry keeps its kind, link target and permission bits,
 * as GNU coreutils 9.4 and git 2.43 do (WSL 2026-12-09: `git mv` is rename(2) — a link stays a
 * link, a 0o600 file stays 0o600; `cp -rp` keeps links as links and every mode).
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const enc = new TextEncoder();
const ENV: Record<string, string> = {
  GIT_AUTHOR_NAME: 'rifty',
  GIT_AUTHOR_EMAIL: 'rifty@localhost',
  GIT_AUTHOR_DATE: '1600000000',
  GIT_COMMITTER_NAME: 'rifty',
  GIT_COMMITTER_EMAIL: 'rifty@localhost',
  GIT_COMMITTER_DATE: '1600000000',
};

const KINDS: Record<string, (fs: MemoryFsSync, at: string) => void> = {
  'file-644': (fs, at) => fs.writeFileSync(at, enc.encode('a'), 0o644),
  'file-755': (fs, at) => fs.writeFileSync(at, enc.encode('b'), 0o755),
  'file-600': (fs, at) => fs.writeFileSync(at, enc.encode('c'), 0o600),
  'dir-700': (fs, at) => {
    fs.mkdirSync(at, { mode: 0o700 });
    fs.writeFileSync(`${at}/inner`, enc.encode('d'));
  },
  'link-to-file': (fs, at) => fs.symlinkSync('file-644', at),
  'link-to-dir': (fs, at) => fs.symlinkSync('dir-700', at),
  dangling: (fs, at) => fs.symlinkSync('nope', at),
};

function tree(root: string): { fs: MemoryFsSync; sh: Shell } {
  const fs = new MemoryFsSync();
  fs.mkdirSync(root, { recursive: true });
  for (const [name, make] of Object.entries(KINDS)) make(fs, `${root}/${name}`);
  return { fs, sh: new Shell({ cwd: root, env: ENV, fileSystem: fs }) };
}

function entry(fs: MemoryFsSync, at: string): string {
  const stat = fs.lstatSync(at);
  const kind = stat.isSymbolicLink ? 'link' : stat.isDirectory ? 'dir' : 'file';
  const target = stat.isSymbolicLink ? ` -> ${fs.readlinkSync(at)}` : '';
  return `${kind} ${((stat.mode ?? 0) & 0o7777).toString(8)}${target}`;
}

describe('mv / cp -rp / git mv keep kind, link target and mode', () => {
  for (const name of Object.keys(KINDS)) {
    for (const [consumer, line] of [
      ['mv', (n: string) => `mv ${n} ../out/${n}`],
      ['cp -rp', (n: string) => `cp -rp ${n} ../out/${n}`],
    ] as const)
      it(`${consumer} ${name}`, async () => {
        const { fs, sh } = tree('/t/src');
        fs.mkdirSync('/t/out', {});
        const before = entry(fs, `/t/src/${name}`);
        const got = await sh.run(line(name));
        expect([got.exitCode, got.stderr]).toEqual([0, '']);
        expect(entry(fs, `/t/out/${name}`)).toBe(before);
      });

    it(`git mv ${name}`, async () => {
      const { fs, sh } = tree('/repo');
      for (const step of ['git init', 'git add .', 'git commit -m init'])
        expect((await sh.run(step)).exitCode).toBe(0);
      const before = entry(fs, `/repo/${name}`);
      const got = await sh.run(`git mv ${name} moved-${name}`);
      if (name === 'dir-700') {
        // A tracked directory is a declared gap, refused by name.
        expect(got.exitCode).toBe(128);
        expect(got.stderr).toContain('git.mv.directory');
        return;
      }
      expect([got.exitCode, got.stderr]).toEqual([0, '']);
      expect(entry(fs, `/repo/moved-${name}`)).toBe(before);
      expect(fs.existsSync(`/repo/${name}`)).toBe(false);
      // Staged as the entry itself: nothing left unstaged.
      const status = (await sh.run('git status --porcelain')).stdout;
      expect(status).toContain(`A  moved-${name}\n`);
      expect(status).not.toMatch(/^.[MD] /m);
    });
  }
});
