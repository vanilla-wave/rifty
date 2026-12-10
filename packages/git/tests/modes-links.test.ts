/**
 * Permission bits + symbolic links through real isomorphic-git over a real {@link MemoryFsSync}
 * namespace view (ADR-0596). Expected entries/oids probed with git 2.43 on Linux (umask 0022):
 *   printf 'echo hi\n' > run.sh; chmod 755 run.sh; printf x > plain.txt; ln -s plain.txt link
 *   mkdir d; ln -s d dlink; printf y > d/f; git add -A; git ls-files -s
 *   → 100644 e25f18… d/f · 120000 c59d9b… dlink · 120000 dab8c7… link · 100644 c1b073… plain.txt
 *     · 100755 8b2fe5… run.sh; commit tree eae89e39931be05aa649fbc6c6ed9977a671f10f
 *   chmod 654 gx → 100644; chmod 744 ux → 100755 (owner x decides)
 *   rm run.sh link dlink; git checkout -- . → run.sh -rwxr-xr-x, link -> plain.txt, dlink -> d
 */
import { type FsSync, normalizePath } from '@riftydev/vfs';
import { MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import git, { type FsClient } from 'isomorphic-git';
import { beforeEach, describe, expect, it } from 'vitest';
import { vfsToGitFs } from '../src/fs-adapter.ts';
import { type Git, makeGit } from '../src/git.ts';

const AUTHOR = { name: 'a', email: 'a@b', timestamp: 1_600_000_000, timezoneOffset: 0 };
const enc = new TextEncoder();

let fs: FsSync;
let g: Git;

const write = (p: string, text: string, mode?: number): void =>
  fs.writeFileSync(normalizePath(`/r/${p}`), enc.encode(text), mode);

/** `git ls-files -s`: path → `<mode> <oid>`. */
async function indexModes(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await git.walk({
    fs: vfsToGitFs(fs) as unknown as FsClient,
    dir: '/r',
    trees: [git.STAGE()],
    map: async (filepath, [entry]) => {
      if (!entry || (await entry.type()) !== 'blob') return;
      out[filepath] = `${(await entry.mode()).toString(8)} ${await entry.oid()}`;
    },
  });
  return out;
}

beforeEach(async () => {
  fs = linkView(new MemoryFsSync());
  fs.mkdirSync('/r', { recursive: true });
  g = makeGit({ fs: vfsToGitFs(fs), dir: '/r' });
  await g.init();
  write('run.sh', 'echo hi\n', 0o755);
  write('plain.txt', 'x');
  fs.symlinkSync('plain.txt', '/r/link');
  fs.mkdirSync('/r/d', {});
  fs.symlinkSync('d', '/r/dlink');
  write('d/f', 'y');
});

describe('git add / commit record modes and links as real git', () => {
  it('stages 100755, 120000 (blob = target) and a dir link as a link', async () => {
    for (const p of ['run.sh', 'plain.txt', 'link', 'dlink', 'd/f']) await g.add(p);
    expect(await indexModes()).toEqual({
      'd/f': '100644 e25f1814e51579d5f55c0f1fe0135ddb28a47f4a',
      dlink: '120000 c59d9b6344f1af00e504ba698129f07a34bbed8d',
      link: '120000 dab8c79946b1756dcd7db770a986ad40d00c07f4',
      'plain.txt': '100644 c1b0730e0133447badcfd47fd144e254807b06e1',
      'run.sh': '100755 8b2fe5434fec16870a71cd8b272c7fcf6d352536',
    });
    await g.commit({ message: 'init', author: AUTHOR });
    expect((await g.log())[0]?.tree).toBe('eae89e39931be05aa649fbc6c6ed9977a671f10f');
    expect(await g.listFiles()).toHaveLength(5);
  });

  it('owner x decides 100755 (654 → 100644, 744 → 100755)', async () => {
    write('gx', 'a', 0o654);
    write('ux', 'b', 0o744);
    await g.add('gx');
    await g.add('ux');
    const modes = await indexModes();
    expect(modes.gx?.split(' ')[0]).toBe('100644');
    expect(modes.ux?.split(' ')[0]).toBe('100755');
  });
});

describe('workdir writers recreate links and the x bit', () => {
  beforeEach(async () => {
    for (const p of ['run.sh', 'plain.txt', 'link', 'dlink', 'd/f']) await g.add(p);
    await g.commit({ message: 'init', author: AUTHOR });
  });

  const removeTracked = (): void => {
    for (const p of ['/r/run.sh', '/r/link', '/r/dlink']) fs.rmSync(p, {});
  };

  const expectRecreated = (): void => {
    expect(fs.statSync('/r/run.sh').mode).toBe(0o755);
    expect(fs.statSync('/r/plain.txt').mode).toBe(0o644);
    expect(fs.lstatSync('/r/link').isSymbolicLink).toBe(true);
    expect(fs.readlinkSync('/r/link')).toBe('plain.txt');
    expect(fs.readlinkSync('/r/dlink')).toBe('d');
    expect(fs.statSync('/r/dlink').isDirectory).toBe(true);
  };

  it('restore from the index (git checkout -- .)', async () => {
    removeTracked();
    await g.checkout({ op: 'restore', pathspecs: ['run.sh', 'link', 'dlink'] });
    expectRecreated();
  });

  it('restore from a tree-ish (git checkout HEAD -- …)', async () => {
    removeTracked();
    await g.checkout({ op: 'restore', pathspecs: ['run.sh', 'link', 'dlink'], source: 'HEAD' });
    expectRecreated();
  });

  it('reset --hard replaces a file standing where a link was, never writing through', async () => {
    fs.rmSync('/r/link', {});
    write('link', 'not a link');
    fs.chmodSync('/r/run.sh', 0o644);
    await g.reset({ target: 'HEAD', mode: 'hard' });
    expectRecreated();
    expect(new TextDecoder().decode(fs.readFileBytesSync('/r/plain.txt'))).toBe('x');
  });

  it('a regular file over a regular file is written in place (same ino), x bit by chmod', async () => {
    const ino = fs.statSync('/r/run.sh').metadata?.ino;
    write('run.sh', 'changed');
    fs.chmodSync('/r/run.sh', 0o644);
    await g.reset({ target: 'HEAD', mode: 'hard' });
    expect(fs.statSync('/r/run.sh').metadata?.ino).toBe(ino);
    expectRecreated();
  });

  it('branch switch (isomorphic-git checkout) writes links and 0o755', async () => {
    await g.checkout({ op: 'switch', ref: 'side', create: true });
    fs.rmSync('/r/run.sh', {});
    fs.rmSync('/r/link', {});
    await g.remove('run.sh');
    await g.remove('link');
    await g.commit({ message: 'drop', author: AUTHOR });
    expect(fs.existsSync('/r/run.sh')).toBe(false);
    await g.checkout({ op: 'switch', ref: 'main' });
    expectRecreated();
  });
});

describe('status', () => {
  beforeEach(async () => {
    for (const p of ['run.sh', 'plain.txt', 'link', 'dlink', 'd/f']) await g.add(p);
    await g.commit({ message: 'init', author: AUTHOR });
  });

  it('never descends a worktree link (git: `?? dlink2`, no `dlink2/f`)', async () => {
    fs.symlinkSync('d', '/r/dlink2');
    const rows = (await g.status()).map((e) => [e.filepath, e.kind === 'supported' && e.status]);
    expect(rows).toEqual([
      ['d/f', '111'],
      ['dlink', '111'],
      ['dlink2', '020'],
      ['link', '111'],
      ['plain.txt', '111'],
      ['run.sh', '111'],
    ]);
  });

  it('a repo reached through a link (`dir` itself, as a cwd) is walked', async () => {
    fs.symlinkSync('/r', '/via');
    const via = makeGit({ fs: vfsToGitFs(fs), dir: '/via' });
    expect((await via.status()).map((e) => e.filepath)).toEqual([
      'd/f',
      'dlink',
      'link',
      'plain.txt',
      'run.sh',
    ]);
  });
});
