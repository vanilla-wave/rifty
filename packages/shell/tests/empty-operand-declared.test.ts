/**
 * The empty operand names nothing (path_resolution(7): `ENOENT`), in every shell command and
 * construct that takes a path: each cell against GNU bash 5.2 / coreutils 9.4 / grep / findutils /
 * git, measured live (bash in a temp dir, `LC_ALL=C`): exit status, stdout, stderr, the tree after.
 * GNU's own per-command answers stay theirs (`rm -f ""` 0, `wc` its zero-length check, `cd ""` no
 * error, `mv f ""` reading the destination as `.`). Root-operand `rm` rows pin GNU's coreutils 9.4
 * output measured inside an isolated `unshare -Urm` pure tmpfs chroot so neither host nor CI ever
 * runs recursive `rm` against `/`. Cells rifty answers otherwise are declared with rifty's row and
 * the reason: pinned both ways, a fix reds its row.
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
  'rm "" .',
  'rm -rf "" d',
  'rm -rf "" d d/.',
  'rm -r d d/.',
  'rm -rf "" .',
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
  'cp -rn d ""',
  'cp -rp d ""',
  'cp -rv d ""',
  'cp -r l ""',
  'cp -rn l ""',
  'cp -rnv l ""',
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
  'tail -n 0 ""',
  'tail -c 0 ""',
  'tail -n 0 "" f',
  'tail -n 0 nope',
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
  'git init -- ""',
  'git init --shared ""',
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
  'git checkout -b x ""',
  'git checkout -b x -- ""',
  'git status ""',
  'git diff ""',
  'git diff -- ""',
  'git log ""',
  'git log -- ""',
  'git reset ""',
  'git reset --hard ""',
  'git reset --soft ""',
  'git reset --mixed ""',
  'git reset "" f',
  'git reset HEAD ""',
  'git reset f ""',
  'git reset --hard HEAD ""',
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
  'cp diagnostic names absolute paths / -n warning / same-file wording differs (backlog shell/cp-mv-diagnostics-name-operand)';
const CP_EMPTY_DEST_DIR =
  'GNU merges directory children into cwd (copy.c reads `""` as `.`); honest delivery needs per-child intents and -n/-p semantics (backlog shell/cp-empty-dest-directory)';
const CP_EMPTY_DEST_DIR_STDERR =
  'cp: Not implemented: shell.cp.empty-dest-directory (merging a directory into the cwd ("") needs per-child intent planning and -n/-p semantics; backlog shell/cp-empty-dest-directory)\n';
const MV_DOT =
  'rename of `.`/`..` is a kernel EBUSY rule owned by the vfs syscall-operations unit (backlog vfs/one-path-walk-for-consumers)';

/** Rifty's row where it is not GNU's, with why. */
const DECLARED: Record<string, { readonly why: string; readonly row: Row }> = {
  'cp -r d ""': { why: CP_EMPTY_DEST_DIR, row: failed(CP_EMPTY_DEST_DIR_STDERR) },
  'cp -rn d ""': { why: CP_EMPTY_DEST_DIR, row: failed(CP_EMPTY_DEST_DIR_STDERR) },
  'cp -rp d ""': { why: CP_EMPTY_DEST_DIR, row: failed(CP_EMPTY_DEST_DIR_STDERR) },
  'cp -rv d ""': { why: CP_EMPTY_DEST_DIR, row: failed(CP_EMPTY_DEST_DIR_STDERR) },
  'cp -r . ""': { why: CP_EMPTY_DEST_DIR, row: failed(CP_EMPTY_DEST_DIR_STDERR) },
  'cp -rn l ""': { why: CP_DIAG, row: { exit: 0, stdout: '', stderr: '', tree: TREE } },
  'cp -rnv l ""': { why: CP_DIAG, row: { exit: 0, stdout: '', stderr: '', tree: TREE } },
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
    command: 'rm / f',
    gnu: failed("rm: cannot remove '/': Is a directory\n", 1, 'd/ d/g="g" l@f'),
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
      why: 'single-segment glob expands `/*` in cwd rather than `/` (backlog shell/glob-absolute-root)',
      row: { exit: 0, stdout: '', stderr: '', tree: '' },
    },
  },
  {
    command: 'rm -rf $UNSET/*',
    gnu: { exit: 0, stdout: '', stderr: '', tree: 'GONE' },
    declared: {
      why: 'unquoted `$UNSET/*` expands `/*` in cwd rather than `/` (backlog shell/glob-absolute-root)',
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
  options: {
    initGit?: boolean;
    extraLinks?: Readonly<Record<string, string>>;
    onIntents?: (intents: readonly VfsMutationIntent[]) => void;
    onAfter?: (fs: MemoryFsSync) => void;
  } = {},
): Promise<Row> {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/t/d', { recursive: true });
  fs.writeFileSync('/t/d/g', new TextEncoder().encode('g'));
  fs.writeFileSync('/t/f', new TextEncoder().encode('f'));
  fs.symlinkSync('f', '/t/l');
  for (const [name, target] of Object.entries(options.extraLinks ?? {})) {
    fs.symlinkSync(target, `/t/${name}`);
  }
  const initGit = options.initGit ?? false;
  if (initGit) {
    const setup = new Shell({
      cwd: '/t',
      fileSystem: fs,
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
  options.onAfter?.(fs);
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

  it('git init --template "" still accepts an empty option value (matches GNU exit 0)', async () => {
    const gnu = linux('git init --template ""', true);
    expect(gnu.exit).toBe(0);
    const seen: VfsMutationIntent[] = [];
    const row = await rifty('git init --template ""', {
      initGit: true,
      onIntents: (intents) => seen.push(...intents),
    });
    expect(row.exit).toBe(0);
    expect(row.stderr).toBe('');
    expect(row.tree).toBe(TREE);
    expect(seen).toEqual([{ kind: 'write', path: '/t/.git' }]);
  });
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

describe('rm intent-equals-removed property across every rm row', () => {
  const rmCommands = [
    ...CELLS.filter((c) => c.startsWith('rm ') || c.includes('&& rm ')),
    ...ROOT_RM_ROWS.map((r) => r.command),
    'rm -r f/.',
    'rm -rf l/.',
    'rm -rf ld/.',
  ];

  for (const command of rmCommands) {
    it(`declared intents equal removed paths: ${command}`, async () => {
      const seen: VfsMutationIntent[] = [];
      let removed: string[] = [];
      await rifty(command, {
        extraLinks: { ld: 'd' },
        onIntents: (intents) => seen.push(...intents),
        onAfter: (fs) => {
          const initial = ['/t/d', '/t/f', '/t/l', '/t/ld'];
          removed = initial.filter((p) => {
            try {
              fs.lstatSync(p);
              return false;
            } catch {
              return true;
            }
          });
        },
      });
      expect(seen).toEqual(removed.map((path) => ({ kind: 'rm', path })));
    });
  }
});

describe('mutation guard declarations: refused empty/root/dot/cp-dir-empty operands declare no mutation', () => {
  const cases: ReadonlyArray<{
    readonly command: string;
    readonly initGit?: boolean;
    readonly expected: readonly VfsMutationIntent[];
  }> = [
    { command: 'touch "" g', expected: [{ kind: 'write', path: '/t/g' }] },
    { command: 'mkdir "" n', expected: [{ kind: 'mkdir', path: '/t/n' }] },
    {
      command: 'cp "" f d',
      expected: [{ kind: 'copy', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    { command: 'cp -r d ""', expected: [] },
    { command: 'cp -rn d ""', expected: [] },
    { command: 'cp -rp d ""', expected: [] },
    { command: 'cp -rv d ""', expected: [] },
    { command: 'cp -rn l ""', expected: [] },
    { command: 'cp -rnv l ""', expected: [] },
    {
      command: 'mv "" f d',
      expected: [{ kind: 'rename', sourcePath: '/t/f', targetPath: '/t/d/f' }],
    },
    { command: 'git init ""', expected: [] },
    { command: 'git init -- ""', expected: [] },
    { command: 'git init --shared ""', expected: [] },
    { command: 'git rm -rf ""', initGit: true, expected: [] },
    { command: 'git rm -rf "" f', initGit: true, expected: [] },
    { command: 'git add ""', initGit: true, expected: [] },
    { command: 'git restore ""', initGit: true, expected: [] },
    { command: 'git checkout ""', initGit: true, expected: [] },
    { command: 'git checkout -- ""', initGit: true, expected: [] },
    { command: 'git checkout -b x ""', initGit: true, expected: [] },
    { command: 'git checkout -b x -- ""', initGit: true, expected: [] },
    { command: 'git reset ""', initGit: true, expected: [] },
    { command: 'git reset --hard ""', initGit: true, expected: [] },
    { command: 'git apply ""', initGit: true, expected: [] },
  ];

  for (const { command, initGit, expected } of cases) {
    it(command, async () => {
      const seen: VfsMutationIntent[] = [];
      let cwdModeAfter: number | undefined;
      await rifty(command, {
        initGit,
        onIntents: (intents) => seen.push(...intents),
        onAfter: (fs) => {
          cwdModeAfter = (fs.statSync('/t').mode ?? 0o755) & 0o777;
        },
      });
      expect(seen).toEqual(expected);
      expect(cwdModeAfter).toBe(0o755);
    });
  }
});
