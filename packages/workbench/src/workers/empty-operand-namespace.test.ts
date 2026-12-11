/**
 * Product-namespace acceptance for PR #765: runs the empty-operand, `rm` preserve-root/intent
 * property, `cp -r <dir> ""` refusal, and `git` empty-operand rows through `Shell` wired to
 * `createProjectTerminalNamespace` (both `/home/project` and `/` mounts), proving that no row
 * passes only because the owner guard was absent.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shell } from '@riftydev/shell';
import type { VfsMutationIntent } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createGuestLayout } from './guest-layout.ts';
import { createProjectTerminalNamespace } from './project-terminal-namespace.ts';

const OWNER_ROOT = '/.rifty/workbench/v2/projects/p/tree';
const enc = new TextEncoder();
const dec = new TextDecoder();

function dumpTree(fs: MemoryFsSync, root: string, skipGit = false): string {
  if (!fs.existsSync(root)) return 'GONE';
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink) {
      out.push(`${n}@${fs.readlinkSync(p)}`);
      return;
    }
    if (!st.isDirectory) {
      out.push(`${n}=${JSON.stringify(dec.decode(fs.readFileBytesSync(p)))}`);
      return;
    }
    out.push(`${n}/`);
    for (const c of fs
      .readdirSync(p)
      .map((e) => e.name)
      .sort()) {
      walk(`${p}/${c}`, `${n}/${c}`);
    }
  };
  for (const c of fs
    .readdirSync(root)
    .map((e) => e.name)
    .sort()) {
    if (skipGit && c === '.git') continue;
    walk(`${root}/${c}`, c);
  }
  return out.join(' ');
}

interface RunResult {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: string;
  readonly ownerIntents: readonly VfsMutationIntent[];
  readonly cwdMode: number;
  readonly removedEntries: readonly string[];
}

async function runInWorkbench(
  command: string,
  options: {
    readonly mount?: '/' | '/home/project';
    readonly initGit?: boolean;
    readonly extraLinks?: Readonly<Record<string, string>>;
    readonly preExistingG?: boolean;
  } = {},
): Promise<RunResult> {
  const mount = options.mount ?? '/home/project';
  const fs = new MemoryFsSync();
  fs.mkdirSync(`${OWNER_ROOT}/d`, { recursive: true });
  fs.chmodSync(OWNER_ROOT, 0o755);
  fs.chmodSync(`${OWNER_ROOT}/d`, 0o700);
  fs.writeFileSync(`${OWNER_ROOT}/d/g`, enc.encode('g'));
  fs.writeFileSync(`${OWNER_ROOT}/f`, enc.encode('f'));
  fs.symlinkSync('f', `${OWNER_ROOT}/l`);
  if (options.preExistingG) fs.writeFileSync(`${OWNER_ROOT}/g`, enc.encode('old\n'));
  for (const [name, target] of Object.entries(options.extraLinks ?? {})) {
    fs.symlinkSync(target, `${OWNER_ROOT}/${name}`);
  }
  const ownerIntents: VfsMutationIntent[] = [];
  const ns = createProjectTerminalNamespace({
    layout: createGuestLayout(mount, OWNER_ROOT),
    fileSystem: fs,
    mutationGuard: async (intents, apply) => {
      ownerIntents.push(...intents);
      return await apply();
    },
  });
  if (options.initGit) {
    const setup = new Shell({
      cwd: mount,
      fileSystem: ns.fileSystem,
      env: {
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });
    await setup.run('git init');
    await setup.run('git add .');
    await setup.run('git commit -m init');
    ownerIntents.length = 0;
  }
  const sh = new Shell({
    cwd: mount,
    fileSystem: ns.fileSystem,
    mutationGuard: ns.mutationGuard,
  });
  const got = await sh.run(command);
  const initial = ['d', 'f', 'l', ...Object.keys(options.extraLinks ?? {})];
  const removedEntries = initial.filter((name) => {
    try {
      fs.lstatSync(`${OWNER_ROOT}/${name}`);
      return false;
    } catch {
      return true;
    }
  });
  return {
    exit: got.exitCode,
    stdout: got.stdout,
    stderr: got.stderr,
    tree: dumpTree(fs, OWNER_ROOT, options.initGit ?? false),
    ownerIntents,
    cwdMode: (fs.statSync(OWNER_ROOT).mode ?? 0o755) & 0o777,
    removedEntries,
  };
}

const TREE = 'd/ d/g="g" f="f" l@f';

describe('workbench project-terminal-namespace: rm intent-equals-removed property', () => {
  const rmCases = [
    'rm ""',
    'rm -f ""',
    'rm -r ""',
    'rm -rf ""',
    'rm -rf "$UNSET"',
    'rm -rf -- ""',
    'rm "" f',
    'rm "" .',
    'rm -rf "" d',
    'rm -rf "" d d/.',
    'rm -r d d/.',
    'rm -rf "" .',
    'rm -rf .',
    'rm -rf ..',
    'rm -rf ./',
    'rm -rf /',
    'rm -r /',
    'rm -rf //',
    'rm -rf /.',
    'rm -rf /..',
    'rm -rf "$UNSET/"',
    'rm -rf / d',
    'rm / f',
    'rm -f /',
    'rm /',
    'rm -rf --preserve-root /',
    'rm -rf --no-preserve-root /',
    'rm -rf /*',
    'rm -rf $UNSET/*',
    'rm -rf //*',
    'rm -rf /./*',
    'rm -rf /../*',
    'rm -r f/.',
    'rm -rf l/.',
    'rm -rf ld/.',
  ];

  for (const mount of ['/home/project', '/'] as const) {
    for (const command of rmCases) {
      it(`[${mount}] ${command}`, async () => {
        const res = await runInWorkbench(command, { mount, extraLinks: { ld: 'd' } });
        expect(res.ownerIntents).toEqual(
          res.removedEntries.map((name) => ({ kind: 'rm', path: `${OWNER_ROOT}/${name}` })),
        );
      });
    }
  }

  it('rm / f removes f and prints GNU Is a directory (no mount-point EPERM abort)', async () => {
    for (const mount of ['/home/project', '/'] as const) {
      const res = await runInWorkbench('rm / f', { mount });
      expect(res.exit).toBe(1);
      expect(res.stderr).toBe("rm: cannot remove '/': Is a directory\n");
      expect(res.tree).toBe('d/ d/g="g" l@f');
      expect(res.ownerIntents).toEqual([{ kind: 'rm', path: `${OWNER_ROOT}/f` }]);
    }
  });

  it('absolute root glob (`echo /*`, `rm -rf /*`, `rm -rf $UNSET/*`) names real root entries and mount guard blocks removal', async () => {
    const echoSub = await runInWorkbench('echo /*', { mount: '/home/project' });
    expect(echoSub.exit).toBe(0);
    expect(echoSub.stdout).toBe('/home /tmp\n');

    const echoFromNested = await runInWorkbench('cd d && echo /*', { mount: '/home/project' });
    expect(echoFromNested.exit).toBe(0);
    expect(echoFromNested.stdout).toBe('/home /tmp\n');

    const echoHome = await runInWorkbench('echo /home/*', { mount: '/home/project' });
    expect(echoHome.exit).toBe(0);
    expect(echoHome.stdout).toBe('/home/project /home/rifty\n');

    const echoRoot = await runInWorkbench('echo /*', { mount: '/' });
    expect(echoRoot.exit).toBe(0);
    expect(echoRoot.stdout).toBe('/d /f /home /l /tmp\n');

    const slashSub = await runInWorkbench('echo /*/', { mount: '/home/project' });
    expect(slashSub.exit).toBe(0);
    expect(slashSub.stdout).toBe('/home/ /tmp/\n');

    const slashCwd = await runInWorkbench('echo */', {
      mount: '/home/project',
      extraLinks: { ld: 'd' },
    });
    expect(slashCwd.exit).toBe(0);
    expect(slashCwd.stdout).toBe('d/ ld/\n');

    const slashRoot = await runInWorkbench('echo */', {
      mount: '/',
      extraLinks: { ld: 'd' },
    });
    expect(slashRoot.exit).toBe(0);
    expect(slashRoot.stdout).toBe('d/ home/ ld/ tmp/\n');

    for (const mount of ['/home/project', '/'] as const) {
      for (const command of [
        'rm -rf /*',
        'rm -rf $UNSET/*',
        'rm -rf //*',
        'rm -rf /./*',
        'rm -rf /../*',
      ]) {
        const res = await runInWorkbench(command, { mount, extraLinks: { ld: 'd' } });
        expect(res.exit).toBe(1);
        expect(res.stderr).toContain(
          'EPERM: /home is a mount point and cannot be replaced or removed',
        );
        expect(res.ownerIntents).toEqual([]);
        expect(res.removedEntries).toEqual([]);
        expect(res.tree).toBe('d/ d/g="g" f="f" l@f ld@d');
      }
    }

    const rmProject = await runInWorkbench('rm -rf /home/project/*', {
      mount: '/home/project',
      extraLinks: { ld: 'd' },
    });
    expect(rmProject.exit).toBe(0);
    expect(rmProject.stderr).toBe('');
    expect(rmProject.tree).toBe('');
    expect(rmProject.ownerIntents).toEqual([
      { kind: 'rm', path: `${OWNER_ROOT}/d` },
      { kind: 'rm', path: `${OWNER_ROOT}/f` },
      { kind: 'rm', path: `${OWNER_ROOT}/l` },
      { kind: 'rm', path: `${OWNER_ROOT}/ld` },
    ]);
  });
});

describe('workbench project-terminal-namespace: cp -r <dir> "" refusal and -n/-p safety', () => {
  const cpRefusalCases = ['cp -r d ""', 'cp -rn d ""', 'cp -rp d ""', 'cp -rv d ""', 'cp -r . ""'];

  for (const mount of ['/home/project', '/'] as const) {
    for (const command of cpRefusalCases) {
      it(`[${mount}] ${command} throws shell.cp.empty-dest-directory with no intent or mode change`, async () => {
        const res = await runInWorkbench(command, { mount, preExistingG: true });
        expect(res.exit).toBe(1);
        expect(res.stderr).toContain('Not implemented: shell.cp.empty-dest-directory');
        expect(res.ownerIntents).toEqual([]);
        expect(res.cwdMode).toBe(0o755);
        expect(res.tree).toBe('d/ d/g="g" f="f" g="old\\n" l@f');
      });
    }
  }

  it('cp -rn l "" and cp -rnv l "" skip cleanly with exit 0, empty stdout, and no intent', async () => {
    for (const command of ['cp -rn l ""', 'cp -rnv l ""']) {
      const res = await runInWorkbench(command);
      expect(res.exit).toBe(0);
      expect(res.stdout).toBe('');
      expect(res.stderr).toBe('');
      expect(res.tree).toBe(TREE);
      expect(res.ownerIntents).toEqual([]);
    }
  });
});

function gnuGit(command: string, initGit: boolean): { exit: number | null; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'wb-git-'));
  try {
    mkdirSync(join(dir, 'd'), { recursive: true });
    writeFileSync(join(dir, 'd', 'g'), 'g');
    writeFileSync(join(dir, 'f'), 'f');
    symlinkSync('f', join(dir, 'l'));
    if (initGit) {
      const env = {
        PATH: '/usr/bin:/bin',
        LC_ALL: 'C',
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      };
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, env });
      spawnSync('git', ['add', '.'], { cwd: dir, env });
      spawnSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, env });
    }
    const r = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
    });
    return { exit: r.status, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('workbench project-terminal-namespace: git empty operands and option values', () => {
  const refusedGitCases = [
    { command: 'git init ""', initGit: false },
    { command: 'git init -- ""', initGit: false },
    { command: 'git init --shared ""', initGit: false },
    { command: 'git rm -rf ""', initGit: true },
    { command: 'git checkout -b x ""', initGit: true },
    { command: 'git checkout -b x -- ""', initGit: true },
    { command: 'git reset --hard ""', initGit: true },
    { command: 'git reset HEAD ""', initGit: true },
    { command: 'git reset f ""', initGit: true },
  ];

  for (const { command, initGit } of refusedGitCases) {
    it(command, async () => {
      const gnu = gnuGit(command, initGit);
      const res = await runInWorkbench(command, { initGit });
      expect(res.exit).toBe(gnu.exit);
      expect(res.stderr).toBe(gnu.stderr);
      expect(res.tree).toBe(TREE);
      expect(res.ownerIntents).toEqual([]);
    });
  }

  it('git init --template "" succeeds and declares owner .git write', async () => {
    const res = await runInWorkbench('git init --template ""', { initGit: true });
    expect(res.exit).toBe(0);
    expect(res.stderr).toBe('');
    expect(res.tree).toBe(TREE);
    expect(res.ownerIntents).toEqual([{ kind: 'write', path: `${OWNER_ROOT}/.git` }]);
  });
});
