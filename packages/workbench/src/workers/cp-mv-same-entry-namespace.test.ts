/**
 * Product-namespace acceptance for cp/mv same-entry and -n dangling-symlink semantics: runs the
 * rows through `Shell` wired to `createProjectTerminalNamespace` (both `/home/project` and `/`
 * mounts), proving refused/skipped operands declare no owner mutation intent and accepted operands
 * declare only what mutates.
 */

import { Shell } from '@riftydev/shell';
import type { VfsMutationIntent } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createGuestLayout } from './guest-layout.ts';
import { createProjectTerminalNamespace } from './project-terminal-namespace.ts';

const OWNER_ROOT = '/.rifty/workbench/v2/projects/p/tree';
const enc = new TextEncoder();
const dec = new TextDecoder();

function dumpTree(fs: MemoryFsSync, root: string): string {
  const out: string[] = [];
  const walk = (p: string, n: string): void => {
    const st = fs.lstatSync(p);
    const m = ((st.mode ?? 0) & 0o7777).toString(8);
    if (st.isSymbolicLink) {
      out.push(`${n}@${fs.readlinkSync(p)}`);
      return;
    }
    if (!st.isDirectory) {
      out.push(`${n}[${m}]=${JSON.stringify(dec.decode(fs.readFileBytesSync(p)))}`);
      return;
    }
    out.push(`${n}[${m}]/`);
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
    walk(`${root}/${c}`, c);
  }
  return out.join(' ');
}

const INIT_TREE =
  'd[750]/ d/a[644]="da" d/lf@../f d/sub[755]/ d/sub/x[644]="x" dangling@nope f[640]="f" g[644]="g" l@f l2@f l3@l ld@d loop@loop lsub@d/sub p@.';

async function runInWorkbench(command: string, mount: '/home/project' | '/' = '/home/project') {
  const fs = new MemoryFsSync();
  fs.mkdirSync(`${OWNER_ROOT}/d/sub`, { recursive: true });
  fs.chmodSync(OWNER_ROOT, 0o755);
  fs.chmodSync(`${OWNER_ROOT}/d`, 0o750);
  fs.chmodSync(`${OWNER_ROOT}/d/sub`, 0o755);
  fs.writeFileSync(`${OWNER_ROOT}/f`, enc.encode('f'), 0o640);
  fs.writeFileSync(`${OWNER_ROOT}/g`, enc.encode('g'), 0o644);
  fs.writeFileSync(`${OWNER_ROOT}/d/a`, enc.encode('da'), 0o644);
  fs.writeFileSync(`${OWNER_ROOT}/d/sub/x`, enc.encode('x'), 0o644);
  fs.symlinkSync('f', `${OWNER_ROOT}/l`);
  fs.symlinkSync('f', `${OWNER_ROOT}/l2`);
  fs.symlinkSync('l', `${OWNER_ROOT}/l3`);
  fs.symlinkSync('nope', `${OWNER_ROOT}/dangling`);
  fs.symlinkSync('../f', `${OWNER_ROOT}/d/lf`);
  fs.symlinkSync('d', `${OWNER_ROOT}/ld`);
  fs.symlinkSync('loop', `${OWNER_ROOT}/loop`);
  fs.symlinkSync('d/sub', `${OWNER_ROOT}/lsub`);
  fs.symlinkSync('.', `${OWNER_ROOT}/p`);

  const ownerIntents: VfsMutationIntent[] = [];
  const ns = createProjectTerminalNamespace({
    layout: createGuestLayout(mount, OWNER_ROOT),
    fileSystem: fs,
    mutationGuard: async (intents, apply) => {
      ownerIntents.push(...intents);
      return await apply();
    },
  });
  const got = await new Shell({
    cwd: mount,
    fileSystem: ns.fileSystem,
    mutationGuard: ns.mutationGuard,
  }).run(command);
  return {
    exit: got.exitCode,
    stdout: got.stdout,
    stderr: got.stderr,
    tree: dumpTree(fs, OWNER_ROOT),
    ownerIntents,
  };
}

describe('workbench project-terminal-namespace: cp/mv same-entry and -n dangling symlinks', () => {
  const unchangedCases: ReadonlyArray<{
    readonly command: string;
    readonly exit: number;
    readonly stderr: string;
  }> = [
    { command: 'cp -r l .', exit: 1, stderr: "cp: 'l' and './l' are the same file\n" },
    { command: 'cp -r l l', exit: 1, stderr: "cp: 'l' and 'l' are the same file\n" },
    { command: 'cp -r l p/l', exit: 0, stderr: '' },
    { command: 'cp -r d/lf ld/lf', exit: 0, stderr: '' },
    { command: 'cp -r d/lf ld', exit: 1, stderr: "cp: 'd/lf' and 'ld/lf' are the same file\n" },
    { command: 'cp -r l p', exit: 1, stderr: "cp: 'l' and 'p/l' are the same file\n" },
    { command: 'cp -r p/l p', exit: 0, stderr: '' },
    { command: 'cp -r ld/lf ld', exit: 0, stderr: '' },
    { command: 'cp -r l f', exit: 1, stderr: "cp: 'l' and 'f' are the same file\n" },
    { command: 'cp -r l3 f', exit: 1, stderr: "cp: 'l3' and 'f' are the same file\n" },
    { command: 'cp -r f l', exit: 1, stderr: "cp: 'f' and 'l' are the same file\n" },
    { command: 'cp f f', exit: 1, stderr: "cp: 'f' and 'f' are the same file\n" },
    { command: 'cp l l2', exit: 1, stderr: "cp: 'l' and 'l2' are the same file\n" },
    {
      command: 'cp -r dangling dangling',
      exit: 1,
      stderr: "cp: 'dangling' and 'dangling' are the same file\n",
    },
    { command: 'cp -rn dangling dangling', exit: 0, stderr: '' },
    { command: 'cp -rn l dangling', exit: 0, stderr: '' },
    { command: 'cp -r loop loop', exit: 1, stderr: "cp: 'loop' and 'loop' are the same file\n" },
    { command: 'cp -r ld .', exit: 1, stderr: "cp: 'ld' and './ld' are the same file\n" },
    { command: 'cp -r d .', exit: 1, stderr: "cp: 'd' and './d' are the same file\n" },
    {
      command: 'cp -r l f .',
      exit: 1,
      stderr: "cp: 'l' and './l' are the same file\ncp: 'f' and './f' are the same file\n",
    },
    { command: 'mv f f', exit: 1, stderr: "mv: 'f' and 'f' are the same file\n" },
    { command: 'mv l l', exit: 1, stderr: "mv: 'l' and 'l' are the same file\n" },
    { command: 'mv l p/l', exit: 1, stderr: "mv: 'l' and 'p/l' are the same file\n" },
    { command: 'mv l f', exit: 1, stderr: "mv: 'l' and 'f' are the same file\n" },
    { command: 'mv l3 f', exit: 1, stderr: "mv: 'l3' and 'f' are the same file\n" },
    {
      command: 'mv dangling dangling',
      exit: 1,
      stderr: "mv: 'dangling' and 'dangling' are the same file\n",
    },
    { command: 'mv -n f dangling', exit: 1, stderr: "mv: not replacing 'dangling'\n" },
    { command: 'mv -n f f', exit: 1, stderr: "mv: not replacing 'f'\n" },
    { command: 'mv loop loop', exit: 1, stderr: "mv: 'loop' and 'loop' are the same file\n" },
  ];

  for (const mount of ['/home/project', '/'] as const) {
    for (const { command, exit, stderr } of unchangedCases) {
      it(`[${mount}] ${command} leaves tree unchanged with zero owner intents`, async () => {
        const res = await runInWorkbench(command, mount);
        expect(res.exit).toBe(exit);
        expect(res.stdout).toBe('');
        expect(res.stderr).toBe(stderr);
        expect(res.tree).toBe(INIT_TREE);
        expect(res.ownerIntents).toEqual([]);
      });
    }
  }

  it('[/] cp -r . . and mv . . refuse same-file cleanly instead of mount-point EPERM', async () => {
    for (const [command, stderr] of [
      ['cp -r . .', "cp: '.' and './.' are the same file\n"],
      ['mv . .', "mv: '.' and './.' are the same file\n"],
    ] as const) {
      const res = await runInWorkbench(command, '/');
      expect(res.exit).toBe(1);
      expect(res.stderr).toBe(stderr);
      expect(res.tree).toBe(INIT_TREE);
      expect(res.ownerIntents).toEqual([]);
    }
  });

  const partialAndAcceptedCases: ReadonlyArray<{
    readonly command: string;
    readonly exit: number;
    readonly stderr: string;
    readonly intents: readonly VfsMutationIntent[];
  }> = [
    {
      command: 'cp -r d/lf f d/',
      exit: 1,
      stderr: "cp: 'd/lf' and 'd/lf' are the same file\n",
      intents: [{ kind: 'copy', sourcePath: `${OWNER_ROOT}/f`, targetPath: `${OWNER_ROOT}/d/f` }],
    },
    {
      command: 'cp d/a f d/',
      exit: 1,
      stderr: "cp: 'd/a' and 'd/a' are the same file\n",
      intents: [{ kind: 'copy', sourcePath: `${OWNER_ROOT}/f`, targetPath: `${OWNER_ROOT}/d/f` }],
    },
    {
      command: 'mv d/a f d/',
      exit: 1,
      stderr: "mv: 'd/a' and 'd/a' are the same file\n",
      intents: [{ kind: 'rename', sourcePath: `${OWNER_ROOT}/f`, targetPath: `${OWNER_ROOT}/d/f` }],
    },
    {
      command: 'mv -n d/a f d/',
      exit: 1,
      stderr: "mv: not replacing 'd/a'\n",
      intents: [{ kind: 'rename', sourcePath: `${OWNER_ROOT}/f`, targetPath: `${OWNER_ROOT}/d/f` }],
    },
    {
      command: 'mv f l',
      exit: 0,
      stderr: '',
      intents: [{ kind: 'rename', sourcePath: `${OWNER_ROOT}/f`, targetPath: `${OWNER_ROOT}/l` }],
    },
    {
      command: 'cp -r l l2',
      exit: 0,
      stderr: '',
      intents: [{ kind: 'copy', sourcePath: `${OWNER_ROOT}/l`, targetPath: `${OWNER_ROOT}/l2` }],
    },
  ];

  for (const mount of ['/home/project', '/'] as const) {
    for (const { command, exit, stderr, intents } of partialAndAcceptedCases) {
      it(`[${mount}] ${command} declares only accepted owner intents`, async () => {
        const res = await runInWorkbench(command, mount);
        expect(res.exit).toBe(exit);
        expect(res.stderr).toBe(stderr);
        expect(res.ownerIntents).toEqual(intents);
      });
    }

    it(`[${mount}] sequential cp -r symlink retarget declares both owner intents`, async () => {
      const fs = new MemoryFsSync();
      for (const d of ['src1', 'dest', 'a', 'b'])
        fs.mkdirSync(`${OWNER_ROOT}/${d}`, { recursive: true });
      fs.writeFileSync(`${OWNER_ROOT}/a/x`, enc.encode('A'), 0o644);
      fs.writeFileSync(`${OWNER_ROOT}/b/x`, enc.encode('B'), 0o644);
      fs.symlinkSync('../b', `${OWNER_ROOT}/src1/d`);
      fs.symlinkSync('../a', `${OWNER_ROOT}/dest/d`);
      fs.symlinkSync('../a/x', `${OWNER_ROOT}/dest/x`);
      const ownerIntents: VfsMutationIntent[] = [];
      const ns = createProjectTerminalNamespace({
        layout: createGuestLayout(mount, OWNER_ROOT),
        fileSystem: fs,
        mutationGuard: async (intents, apply) => {
          ownerIntents.push(...intents);
          return await apply();
        },
      });
      const got = await new Shell({
        cwd: mount,
        fileSystem: ns.fileSystem,
        mutationGuard: ns.mutationGuard,
      }).run('cp -r src1/d dest/d/x dest');
      expect(got.exitCode).toBe(0);
      expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/a/x`))).toBe('B');
      expect(ownerIntents).toEqual([
        { kind: 'copy', sourcePath: `${OWNER_ROOT}/src1/d`, targetPath: `${OWNER_ROOT}/dest/d` },
        { kind: 'copy', sourcePath: `${OWNER_ROOT}/dest/d/x`, targetPath: `${OWNER_ROOT}/dest/x` },
      ]);
    });

    it(`[${mount}] sequential mv symlink retarget declares both owner intents`, async () => {
      const fs = new MemoryFsSync();
      for (const d of ['src1', 'dest', 'b'])
        fs.mkdirSync(`${OWNER_ROOT}/${d}`, { recursive: true });
      fs.writeFileSync(`${OWNER_ROOT}/b/x`, enc.encode('B'), 0o644);
      fs.writeFileSync(`${OWNER_ROOT}/dest/x`, enc.encode('A'), 0o644);
      fs.symlinkSync('../b', `${OWNER_ROOT}/src1/d`);
      fs.symlinkSync('.', `${OWNER_ROOT}/dest/d`);
      const ownerIntents: VfsMutationIntent[] = [];
      const ns = createProjectTerminalNamespace({
        layout: createGuestLayout(mount, OWNER_ROOT),
        fileSystem: fs,
        mutationGuard: async (intents, apply) => {
          ownerIntents.push(...intents);
          return await apply();
        },
      });
      const got = await new Shell({
        cwd: mount,
        fileSystem: ns.fileSystem,
        mutationGuard: ns.mutationGuard,
      }).run('mv src1/d dest/d/x dest');
      expect(got.exitCode).toBe(0);
      expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/dest/x`))).toBe('B');
      expect(fs.existsSync(`${OWNER_ROOT}/b/x`)).toBe(false);
      expect(ownerIntents).toEqual([
        { kind: 'rename', sourcePath: `${OWNER_ROOT}/src1/d`, targetPath: `${OWNER_ROOT}/dest/d` },
        {
          kind: 'rename',
          sourcePath: `${OWNER_ROOT}/dest/d/x`,
          targetPath: `${OWNER_ROOT}/dest/x`,
        },
      ]);
    });

    for (const command of [
      'mv . f g e',
      'mv f . g e',
      'mv f g . e',
      'cp -r . f g e',
      'cp -r f . g e',
      'cp -r f g . e',
    ]) {
      it(`[${mount}] ${command} continues remaining operands when mount-point operand is refused`, async () => {
        const fs = new MemoryFsSync();
        fs.mkdirSync(`${OWNER_ROOT}/e`, { recursive: true });
        fs.writeFileSync(`${OWNER_ROOT}/f`, enc.encode('f'), 0o644);
        fs.writeFileSync(`${OWNER_ROOT}/g`, enc.encode('g'), 0o644);
        const ownerIntents: VfsMutationIntent[] = [];
        const ns = createProjectTerminalNamespace({
          layout: createGuestLayout(mount, OWNER_ROOT),
          fileSystem: fs,
          mutationGuard: async (intents, apply) => {
            ownerIntents.push(...intents);
            return await apply();
          },
        });
        const got = await new Shell({
          cwd: mount,
          fileSystem: ns.fileSystem,
          mutationGuard: ns.mutationGuard,
        }).run(command);
        const isMv = command.startsWith('mv ');
        expect(got.exitCode).toBe(1);
        expect(got.stderr.length).toBeGreaterThan(0);
        expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/e/f`))).toBe('f');
        expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/e/g`))).toBe('g');
        expect(fs.existsSync(`${OWNER_ROOT}/f`)).toBe(!isMv);
        expect(fs.existsSync(`${OWNER_ROOT}/g`)).toBe(!isMv);
        const kind = isMv ? 'rename' : 'copy';
        expect(ownerIntents).toContainEqual({
          kind,
          sourcePath: `${OWNER_ROOT}/f`,
          targetPath: `${OWNER_ROOT}/e/f`,
        });
        expect(ownerIntents).toContainEqual({
          kind,
          sourcePath: `${OWNER_ROOT}/g`,
          targetPath: `${OWNER_ROOT}/e/g`,
        });
      });
    }

    it(`[${mount}] non-operand guard failure stops mv/cp immediately without running later operands`, async () => {
      for (const command of ['mv f g e', 'cp f g e']) {
        const fs = new MemoryFsSync();
        fs.mkdirSync(`${OWNER_ROOT}/e`, { recursive: true });
        fs.writeFileSync(`${OWNER_ROOT}/f`, enc.encode('f'), 0o644);
        fs.writeFileSync(`${OWNER_ROOT}/g`, enc.encode('g'), 0o644);
        let calls = 0;
        const ns = createProjectTerminalNamespace({
          layout: createGuestLayout(mount, OWNER_ROOT),
          fileSystem: fs,
          mutationGuard: async (_intents, apply) => {
            calls++;
            if (calls === 1) throw new Error('owner gone');
            return await apply();
          },
        });
        const got = await new Shell({
          cwd: mount,
          fileSystem: ns.fileSystem,
          mutationGuard: ns.mutationGuard,
        }).run(command);
        expect(got.exitCode).toBe(1);
        expect(got.stderr).toContain('owner gone');
        expect(calls).toBe(1);
        expect(fs.existsSync(`${OWNER_ROOT}/e/f`)).toBe(false);
        expect(fs.existsSync(`${OWNER_ROOT}/e/g`)).toBe(false);
      }
    });

    it(`[${mount}] -n re-checks destination inside apply so concurrent write during guard wait is preserved`, async () => {
      for (const [command, exit] of [
        ['cp -n f g', 0],
        ['mv -n f g', 1],
      ] as const) {
        const fs = new MemoryFsSync();
        fs.mkdirSync(OWNER_ROOT, { recursive: true });
        fs.writeFileSync(`${OWNER_ROOT}/f`, enc.encode('F'), 0o644);
        const ns = createProjectTerminalNamespace({
          layout: createGuestLayout(mount, OWNER_ROOT),
          fileSystem: fs,
          mutationGuard: async (_intents, apply) => {
            fs.writeFileSync(`${OWNER_ROOT}/g`, enc.encode('SAVED'), 0o644);
            return await apply();
          },
        });
        const got = await new Shell({
          cwd: mount,
          fileSystem: ns.fileSystem,
          mutationGuard: ns.mutationGuard,
        }).run(command);
        expect(got.exitCode).toBe(exit);
        expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/g`))).toBe('SAVED');
        expect(dec.decode(fs.readFileBytesSync(`${OWNER_ROOT}/f`))).toBe('F');
      }
    });
  }
});
