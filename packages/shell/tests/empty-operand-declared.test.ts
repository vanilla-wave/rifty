/**
 * The empty operand names nothing (path_resolution(7): `ENOENT`), in every shell command and
 * construct that takes a path: each cell against GNU bash 5.2 / coreutils 9.4 / grep / findutils /
 * git, measured live (bash in a temp dir, `LC_ALL=C`): exit status, stdout, stderr, the tree after.
 * GNU's own per-command answers stay theirs (`rm -f ""` 0, `wc` its zero-length check, `cd ""` no
 * error, `cp -r d ""`/`mv f ""` reading the destination as `.`). Root-operand `rm` rows pin GNU's
 * coreutils 9.4 output measured inside an isolated `unshare -Urm` pure tmpfs chroot so neither host
 * nor CI ever runs recursive `rm` against `/`. Cells rifty answers otherwise are declared with
 * rifty's row and the reason: pinned both ways, a fix reds its row.
 *
 *   /t/d/g "g"  /t/f "f"  /t/l -> f
 */

import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VfsMutationIntent } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/index.ts';

const CELLS = [
  'rm ""',
  'rm -f ""',
  'rm -r ""',
  'rm -rf ""',
  'rm -rf "$UNSET"',
  'rm -rf "$A$B"',
  'rm -rf -- ""',
  'rm "" f',
  'rm -rf "" d',
  'cd "" && rm -rf *',
  'rm -rf .',
  'rm -rf ..',
  'rm -rf ./',
  'ls ""',
  'ls -l ""',
  'ls -a ""',
  'ls "" d',
  // A missing operand is ls's serious trouble (exit 2), whatever its name.
  'ls nope',
  'ls nope d',
  'touch ""',
  'touch "" g',
  'cp f ""',
  'cp "" x',
  'cp -r "" x',
  'cp -r d ""',
  'cp -r l ""',
  'cp -r . ""',
  'cp -r . .',
  'cp f d ""',
  'cp "" f d',
  'mv f ""',
  'mv "" x',
  'mv d ""',
  'mv l ""',
  'mv -n f ""',
  'mv -n d ""',
  'mv -n l ""',
  'mv f d ""',
  'mv "" f d',
  'mv . ../x',
  'mv .. x',
  'mv d/. x',
  'mv . x',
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
  'basename ""',
  'basename -a "" f',
  'dirname ""',
  'cd "" && pwd',
  'echo x > ""',
  'echo x >> ""',
  'cat < ""',
  '> ""',
  '>> ""',
  '< ""',
  'X=1 > ""',
  '""',
  '"" x',
  'which ""',
  'env ""',
  'git init ""',
  'git init -q ""',
  'git clone https://example.com/repo.git ""',
];

const GIT_REPO_CELLS = [
  'git rm -rf ""',
  'git rm -rf "$UNSET"',
  'git rm -rf -- ""',
  'git rm -rf "" f',
  'git rm ""',
  'git rm -r --cached ""',
  'git add ""',
  'git restore ""',
  'git checkout ""',
  'git checkout -- ""',
  'git status ""',
  'git diff ""',
  'git diff -- ""',
  'git log ""',
  'git log -- ""',
  'git reset -- ""',
  'git mv "" x',
  'git mv f ""',
  'git mv d/g ""',
  'git apply ""',
];

interface Row {
  readonly exit: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: string;
}

const TREE = 'd/ d/g="g" f="f" l@f';
const failed = (stderr: string, exit = 1, tree = TREE): Row => ({ exit, stdout: '', stderr, tree });
const REDIRECT =
  "the shell's redirect diagnostic, same for every operand (backlog shell/redirect-opens-after-command)";
const COMMANDLESS_REDIRECT =
  'commandless redirects have no command in shell.ts, same for every operand (backlog shell/redirect-opens-after-command)';
const TARGET =
  'cp/mv multi-source wording predates coreutils 9.4, same for every operand (backlog shell/cp-mv-diagnostics-name-operand)';
const CP_DIAG =
  'cp diagnostic names absolute paths / same-file wording differs (backlog shell/cp-mv-diagnostics-name-operand)';
const MV_DOT =
  'rename of `.`/`..` is a kernel EBUSY rule owned by the vfs syscall-operations unit (backlog vfs/one-path-walk-for-consumers)';

/** Rifty's row where it is not GNU's, with why. */
const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {
  'cp -r . ""': {
    why: CP_DIAG,
    row: failed("cp: cannot copy a directory, '/t', into itself, '/t'\n"),
  },
  'cp -r . .': {
    why: CP_DIAG,
    row: failed("cp: cannot copy a directory, '/t', into itself, '/t/t'\n"),
  },
  'cp f d ""': { why: TARGET, row: failed("cp: target '' is not a directory\n") },
  'mv f d ""': { why: TARGET, row: failed("mv: target '' is not a directory\n") },
  'mv . ../x': { why: MV_DOT, row: { exit: 0, stdout: '', stderr: '', tree: 'GONE' } },
  'mv .. x': {
    why: MV_DOT,
    row: failed("mv: cannot move '/t/..' to '/t/x': EBUSY\n"),
  },
  'mv d/. x': {
    why: MV_DOT,
    row: { exit: 0, stdout: '', stderr: '', tree: 'f="f" l@f x/ x/g="g"' },
  },
  'mv . x': {
    why: MV_DOT,
    row: failed("mv: cannot move '/t' to '/t/x': Invalid argument\n"),
  },
  'echo x > ""': {
    why: REDIRECT,
    row: failed('echo: redirect write failed: : ENOENT:  [EREDIRECT]\n'),
  },
  'echo x >> ""': {
    why: REDIRECT,
    row: failed('echo: redirect write failed: : ENOENT:  [EREDIRECT]\n'),
  },
  'cat < ""': { why: REDIRECT, row: failed('cat: : No such file or directory\n') },
  '> ""': { why: COMMANDLESS_REDIRECT, row: failed(': command not found\n', 127) },
  '>> ""': { why: COMMANDLESS_REDIRECT, row: failed(': command not found\n', 127) },
  '< ""': { why: REDIRECT, row: failed(': : No such file or directory\n') },
  'X=1 > ""': { why: COMMANDLESS_REDIRECT, row: failed(': command not found\n', 127) },
};

/**
 * Root-operand `rm` rows: GNU values pinned from live coreutils 9.4 / bash 5.2.21 (`LC_ALL=C`)
 * measured inside an isolated `unshare -Urm` pure tmpfs chroot so this test never executes a
 * recursive `rm` on `/` against the host or CI runner.
 */
const ROOT_RM_ROWS: ReadonlyArray<{
  readonly command: string;
  readonly gnu: Row;
  readonly declared?: { readonly why: string; readonly row: Row };
}> = [
  {
    command: 'rm -rf /',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n",
    ),
  },
  {
    command: 'rm -r /',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n",
    ),
  },
  {
    command: 'rm -rf //',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '//' (same as '/')\nrm: use --no-preserve-root to override this failsafe\n",
    ),
  },
  {
    command: 'rm -rf /.',
    gnu: failed("rm: refusing to remove '.' or '..' directory: skipping '/.'\n"),
  },
  {
    command: 'rm -rf /..',
    gnu: failed("rm: refusing to remove '.' or '..' directory: skipping '/..'\n"),
  },
  {
    command: 'rm -rf "$UNSET/"',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n",
    ),
  },
  {
    command: 'rm -rf / d',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n",
      1,
      'f="f" l@f',
    ),
  },
  {
    command: 'rm -f /',
    gnu: failed("rm: cannot remove '/': Is a directory\n"),
  },
  {
    command: 'rm /',
    gnu: failed("rm: cannot remove '/': Is a directory\n"),
  },
  {
    command: 'rm -rf --preserve-root /',
    gnu: failed(
      "rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n",
    ),
  },
  {
    command: 'rm -rf --no-preserve-root /',
    gnu: failed("rm: cannot remove '/': Device or resource busy\n", 1, 'GONE'),
    declared: {
      why: 'rifty refuses --no-preserve-root loudly rather than emptying the VFS root',
      row: failed(
        'rm: Not implemented: shell.rm.--no-preserve-root (removing / is not implemented)\n',
      ),
    },
  },
  {
    command: 'rm -rf /*',
    gnu: { exit: 0, stdout: '', stderr: '', tree: 'GONE' },
    declared: {
      why: 'single-segment glob expands `/*` in cwd rather than `/` (backlog shell/glob-expansion)',
      row: { exit: 0, stdout: '', stderr: '', tree: '' },
    },
  },
];

/** Kinds, contents, sorted: `d/ d/g="g" f="f"`; `GONE` when the cwd itself is. */
function dump(
  read: (p: string) => {
    dir: boolean;
    link: string | null;
    children: () => string[];
    text: () => string;
  },
  root: string,
  skipGit = false,
): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const e = read(p);
    if (e.link !== null || !e.dir) {
      out.push(e.link !== null ? `${n}@${e.link}` : `${n}=${JSON.stringify(e.text())}`);
      return;
    }
    out.push(`${n}/`);
    for (const c of e.children().sort()) walk(`${p}/${c}`, `${n}/${c}`);
  };
  for (const c of read(root).children().sort()) {
    if (skipGit && c === '.git') continue;
    walk(`${root}/${c}`, c);
  }
  return out.join(' ');
}

function linux(command: string, initGit = false): Row {
  const outer = mkdtempSync(join(tmpdir(), 'empty-operand-'));
  const dir = join(outer, 't');
  try {
    mkdirSync(join(dir, 'd'), { recursive: true });
    writeFileSync(join(dir, 'd', 'g'), 'g');
    writeFileSync(join(dir, 'f'), 'f');
    symlinkSync('f', join(dir, 'l'));
    if (initGit) {
      spawnSync('git', ['init', '-q'], {
        cwd: dir,
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      });
      spawnSync('git', ['add', '.'], {
        cwd: dir,
        env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      });
    }
    const got = spawnSync('bash', ['-c', command], {
      cwd: dir,
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
      encoding: 'utf8',
    });
    const exists = (() => {
      try {
        lstatSync(dir);
        return true;
      } catch {
        return false;
      }
    })();
    const tree = exists
      ? dump(
          (p) => ({
            dir: lstatSync(p).isDirectory(),
            link: lstatSync(p).isSymbolicLink() ? readlinkSync(p) : null,
            children: () => readdirSync(p),
            text: () => readFileSync(p, 'utf8'),
          }),
          dir,
          initGit,
        )
      : 'GONE';
    return {
      exit: got.status,
      stdout: got.stdout.replaceAll(dir, '/t'),
      // The shell's own diagnostics name no `bash: line N:` (rifty runs no script file).
      stderr: got.stderr.replaceAll('bash: line 1: ', ''),
      tree,
    };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

const dec = new TextDecoder();

async function rifty(
  command: string,
  options: { initGit?: boolean; onIntents?: (intents: readonly VfsMutationIntent[]) => void } = {},
): Promise<Row> {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/d', { recursive: true });
  fs.writeFileSync('/t/d/g', new TextEncoder().encode('g'));
  fs.writeFileSync('/t/f', new TextEncoder().encode('f'));
  fs.symlinkSync('f', '/t/l');
  const initGit = options.initGit ?? false;
  if (initGit) {
    const setup = new Shell({ cwd: '/t', fileSystem: fs });
    await setup.run('git init');
    await setup.run('git add .');
  }
  const got = await new Shell({
    cwd: '/t',
    fileSystem: fs,
    ...(options.onIntents
      ? {
          mutationGuard: async (intents, apply) => {
            options.onIntents!(intents);
            return await apply();
          },
        }
      : {}),
  }).run(command);
  const tree = fs.existsSync('/t')
    ? dump(
        (p) => ({
          dir: fs.lstatSync(p).isDirectory,
          link: fs.lstatSync(p).isSymbolicLink === true ? fs.readlinkSync(p) : null,
          children: () => fs.readdirSync(p).map((e) => e.name),
          text: () => dec.decode(fs.readFileBytesSync(p)),
        }),
        '/t',
        initGit,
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

describe('git empty pathspec and path operands: rifty git as live GNU git', () => {
  for (const command of GIT_REPO_CELLS) {
    it(command, async () => {
      const gnu = linux(command, true);
      const row = await rifty(command, { initGit: true });
      expect(row).toEqual(gnu);
    });
  }
});

describe('rm preserve-root: rifty rm against pinned coreutils 9.4 (isolated chroot)', () => {
  for (const { command, gnu, declared } of ROOT_RM_ROWS) {
    it(command, async () => {
      const row = await rifty(command);
      if (declared === undefined) {
        expect(row).toEqual(gnu);
        return;
      }
      expect(row).toEqual(declared.row);
      expect(row).not.toEqual(gnu);
    });
  }
});

describe('mutation guard declarations: refused empty/root/dot operands declare no mutation', () => {
  const cases: ReadonlyArray<{
    readonly command: string;
    readonly initGit?: boolean;
    readonly expected: readonly VfsMutationIntent[];
  }> = [
    { command: 'rm -rf ""', expected: [] },
    { command: 'rm "" f', expected: [{ kind: 'rm', path: '/t/f' }] },
    { command: 'rm -rf "" .', expected: [] },
    { command: 'rm -rf /', expected: [] },
    { command: 'rm -rf / d', expected: [{ kind: 'rm', path: '/t/d' }] },
    { command: 'touch "" g', expected: [{ kind: 'write', path: '/t/g' }] },
    { command: 'mkdir "" n', expected: [{ kind: 'mkdir', path: '/t/n' }] },
    {
      command: 'cp "" f d',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    { command: 'cp -r d ""', expected: [{ kind: 'copy', sourcePath: '/t/d', targetPath: '/t' }] },
    {
      command: 'mv "" f d',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    { command: 'git init ""', expected: [] },
    { command: 'git rm -rf ""', initGit: true, expected: [] },
    { command: 'git rm -rf "" f', initGit: true, expected: [] },
    { command: 'git add ""', initGit: true, expected: [] },
    { command: 'git restore ""', initGit: true, expected: [] },
    { command: 'git checkout -- ""', initGit: true, expected: [] },
    { command: 'git apply ""', initGit: true, expected: [] },
  ];

  for (const { command, initGit, expected } of cases) {
    it(command, async () => {
      const seen: VfsMutationIntent[] = [];
      await rifty(command, { initGit, onIntents: (intents) => seen.push(...intents) });
      expect(seen).toEqual(expected);
    });
  }
});
