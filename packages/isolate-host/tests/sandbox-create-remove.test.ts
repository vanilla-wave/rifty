/**
 * Generated path-semantics matrix for `@riftydev/isolate-host` sandbox host operations (`writeFile`,
 * `readFile`, `list`, `remove`) and guest `exec` operations through `node:fs` (`open`, `writeFile`,
 * `unlink`, `rmdir`, `rename` from/to, `stat`, `lstat`).
 *
 * Oracles:
 * - In-jail shapes: live Node inside `<mkdtemp>/jail/a/b/workspace`, every mutating call gated by
 *   {@link createOracleJail} / {@link assertInsideJail}.
 * - Root / above-`/` shapes: pinned live capture from an isolated mount namespace
 *   (`unshare -Urm` + tmpfs + chroot: `sandbox-root-oracle.json`).
 * - Sandbox-own contracts (empty string on host ops, removing `/`): pinned to `main`.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.ts';
import { assertInsideJail, createOracleJail } from './oracle-jail.ts';

interface Sandbox {
  writeFile(path: string, data: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
  list(path?: string): Promise<readonly { name: string }[]>;
  exec(path: string): Promise<{ exitCode: number | null; stdout: string; stderr: string }>;
  destroy(): Promise<void>;
}
const createSandbox = (): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: () => Promise<Sandbox> }).createSandbox();

const rootOracle = JSON.parse(
  fs.readFileSync(new URL('./sandbox-root-oracle.json', import.meta.url), 'utf8'),
) as {
  readonly host: Record<string, string>;
  readonly guest: Record<string, string>;
};

const MAKE = `const fs = require('fs');
fs.mkdirSync('deep/sub', { recursive: true });
fs.writeFileSync('deep/f', 'deep');
fs.writeFileSync('deep/sub/s', 'sub');
fs.writeFileSync('file', 'F');
fs.writeFileSync('../sib', 'SIB');
fs.mkdirSync('../sibdir', { recursive: true });
fs.symlinkSync('deep/sub', 'L');
fs.symlinkSync('deep/sub', 'ldir');
fs.symlinkSync('ldir', 'lchain');
fs.symlinkSync('deep', 'lpar');
fs.symlinkSync('..', 'lup');
fs.symlinkSync('file', 'lfile');
fs.symlinkSync('nope', 'ldang');
fs.symlinkSync('file/', 'fs');
fs.symlinkSync('ghost/', 'ds');
fs.symlinkSync('/', 'root');
fs.symlinkSync('deep/sub', 'lguest');`;

const REMOVES = ['L/..', 'deep/sub/..'] as const;

const IN_JAIL_SHAPES = [
  '../sib',
  '../sibmiss',
  '../sibdir/',
  'deep/../file',
  'deep/../miss',
  'lpar/../file',
  'lpar/../miss',
  'deep/sub/..',
  'ldir/..',
  'lchain/..',
  'lguest/..',
  'file/',
  'deep/',
  'miss/',
  'ldir/',
  'lfile/',
  'ldang/',
  'lchain/',
  'lpar/f/',
  'lpar/miss/',
  'lguest/',
  'ldir',
  'ldir/.',
  'ldir/s',
  'ldir/miss',
  'lchain',
  'lchain/.',
  'lchain/s',
  'lpar/f',
  'lpar/miss',
  'lguest',
  'lguest/.',
  'lguest/s',
  'lup/workspace/file',
  'lup/workspace/miss',
  'fs',
  'ds',
] as const;

const ROOT_SHAPES = [
  '/',
  '/.',
  '/..',
  'root',
  '../../../../../../above',
  '../../../../../../above/',
] as const;

const HOST_OPS = ['writeFile', 'readFile', 'list', 'remove'] as const;
type HostOp = (typeof HOST_OPS)[number];

const GUEST_OPS = [
  'openW',
  'openRC',
  'openWx',
  'writeFile',
  'unlink',
  'rmdir',
  'renameFrom',
  'renameTo',
  'stat',
  'lstat',
] as const;

const code = (error: unknown): string => String((error as { code?: unknown }).code);
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function assertNoHostLeak(msg: string, jailRoot?: string): void {
  if (jailRoot !== undefined) expect(msg).not.toContain(jailRoot);
  expect(msg).not.toMatch(/\/home\/|packages\/isolate-host|isolate-host-/u);
}

async function outcome(run: () => unknown): Promise<{ code: string; message: string }> {
  try {
    await run();
    return { code: 'ok', message: '' };
  } catch (error) {
    return { code: code(error), message: messageOf(error) };
  }
}

/** Runs the guest-side matrix inside the isolate sandbox (fresh tree per op × shape). */
function guestMatrixProgram(shapes: readonly string[]): string {
  return `const fs = require('node:fs');
const path = require('node:path');
const C = fs.constants;
const SHAPES = ${JSON.stringify(shapes)};
const OPS = {
  openW: (p) => { const fd = fs.openSync(p, C.O_WRONLY | C.O_CREAT); fs.closeSync(fd); },
  openRC: (p) => { const fd = fs.openSync(p, C.O_RDONLY | C.O_CREAT); fs.closeSync(fd); },
  openWx: (p) => { const fd = fs.openSync(p, C.O_WRONLY | C.O_CREAT | C.O_EXCL); fs.closeSync(fd); },
  writeFile: (p) => fs.writeFileSync(p, 'X'),
  unlink: (p) => fs.unlinkSync(p),
  rmdir: (p) => fs.rmdirSync(p),
  renameFrom: (p) => fs.renameSync(p, 'out'),
  renameTo: (p) => fs.renameSync('file', p),
  stat: (p) => { fs.statSync(p); },
  lstat: (p) => { fs.lstatSync(p); },
};
const root = process.cwd();
const out = {};
let n = 0;
for (const shape of SHAPES) {
  for (const op of Object.keys(OPS)) {
    try { fs.rmSync('/above', { recursive: true, force: true }); } catch {}
    const box = path.join(root, 'runs', 'c' + n++);
    const w = path.join(box, 'workspace');
    fs.mkdirSync(path.join(w, 'deep', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(w, 'deep', 'f'), 'deep');
    fs.writeFileSync(path.join(w, 'deep', 'sub', 's'), 'sub');
    fs.writeFileSync(path.join(w, 'file'), 'F');
    fs.writeFileSync(path.join(box, 'sib'), 'SIB');
    fs.mkdirSync(path.join(box, 'sibdir'), { recursive: true });
    fs.symlinkSync('deep/sub', path.join(w, 'ldir'));
    fs.symlinkSync('ldir', path.join(w, 'lchain'));
    fs.symlinkSync('deep', path.join(w, 'lpar'));
    fs.symlinkSync('..', path.join(w, 'lup'));
    fs.symlinkSync('file', path.join(w, 'lfile'));
    fs.symlinkSync('nope', path.join(w, 'ldang'));
    fs.symlinkSync('file/', path.join(w, 'fs'));
    fs.symlinkSync('ghost/', path.join(w, 'ds'));
    fs.symlinkSync('/', path.join(w, 'root'));
    process.chdir(w);
    // Guest-created link during the run.
    fs.symlinkSync('deep/sub', 'lguest');
    let res = 'ok';
    let msg = '';
    try {
      OPS[op](shape);
    } catch (e) {
      res = String(e.code);
      msg = String(e.message || '');
    } finally {
      process.chdir(root);
    }
    out[op + ' ' + shape] = { code: res, msg };
    fs.rmSync(box, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(out));
`;
}

/** Runs the Node-side oracle for the guest matrix using the single shared {@link assertInsideJail}. */
function runGuestOracleInJail(
  shapes: readonly string[],
): Record<string, { code: string; msg: string }> {
  const C = fs.constants;
  const jail = createOracleJail('isolate-host-guest-matrix-');
  const prevCwd = process.cwd();
  const out: Record<string, { code: string; msg: string }> = {};
  let n = 0;
  try {
    for (const shape of shapes) {
      for (const op of GUEST_OPS) {
        const box = join(jail.workspace, 'runs', `c${n++}`);
        const w = join(box, 'workspace');
        fs.mkdirSync(join(w, 'deep', 'sub'), { recursive: true });
        fs.writeFileSync(join(w, 'deep', 'f'), 'deep');
        fs.writeFileSync(join(w, 'deep', 'sub', 's'), 'sub');
        fs.writeFileSync(join(w, 'file'), 'F');
        fs.writeFileSync(join(box, 'sib'), 'SIB');
        fs.mkdirSync(join(box, 'sibdir'), { recursive: true });
        fs.symlinkSync('deep/sub', join(w, 'ldir'));
        fs.symlinkSync('ldir', join(w, 'lchain'));
        fs.symlinkSync('deep', join(w, 'lpar'));
        fs.symlinkSync('..', join(w, 'lup'));
        fs.symlinkSync('file', join(w, 'lfile'));
        fs.symlinkSync('nope', join(w, 'ldang'));
        fs.symlinkSync('file/', join(w, 'fs'));
        fs.symlinkSync('ghost/', join(w, 'ds'));
        fs.symlinkSync('/', join(w, 'root'));
        fs.symlinkSync('deep/sub', join(w, 'lguest'));
        process.chdir(w);
        const abs = shape === '' ? '' : shape.startsWith('/') ? shape : `${w}/${shape}`;
        let res = 'ok';
        let msg = '';
        try {
          if (abs !== '') {
            if (op === 'openW' || op === 'openRC' || op === 'openWx' || op === 'writeFile')
              assertInsideJail(jail.jailRoot, abs, true);
            else if (op === 'unlink' || op === 'rmdir' || op === 'renameFrom' || op === 'renameTo')
              assertInsideJail(jail.jailRoot, abs, false);
          }
          if (op === 'openW') fs.closeSync(fs.openSync(shape, C.O_WRONLY | C.O_CREAT));
          else if (op === 'openRC') fs.closeSync(fs.openSync(shape, C.O_RDONLY | C.O_CREAT));
          else if (op === 'openWx')
            fs.closeSync(fs.openSync(shape, C.O_WRONLY | C.O_CREAT | C.O_EXCL));
          else if (op === 'writeFile') fs.writeFileSync(shape, 'X');
          else if (op === 'unlink') fs.unlinkSync(shape);
          else if (op === 'rmdir') fs.rmdirSync(shape);
          else if (op === 'renameFrom') fs.renameSync(shape, 'out');
          else if (op === 'renameTo') fs.renameSync('file', shape);
          else if (op === 'stat') fs.statSync(shape);
          else fs.lstatSync(shape);
        } catch (error) {
          if (messageOf(error).startsWith('oracle guard:')) throw error;
          res = code(error);
          msg = messageOf(error);
        } finally {
          process.chdir(prevCwd);
        }
        out[`${op} ${shape}`] = { code: res, msg };
        assertInsideJail(jail.jailRoot, box, false);
        fs.rmSync(box, { recursive: true, force: true });
      }
    }
    return out;
  } finally {
    process.chdir(prevCwd);
    jail.cleanup();
  }
}

describe('oracle jail guard rejects escapes', () => {
  it('throws for /, /tmp, jail root itself, symlink escapes, and symlink/../victim escapes', () => {
    const jail = createOracleJail('isolate-host-guard-');
    const outside = createOracleJail('isolate-host-outside-');
    try {
      fs.mkdirSync(join(outside.workspace, 'sub'), { recursive: true });
      fs.symlinkSync('/', join(jail.workspace, 'esc'));
      fs.symlinkSync('/nonexistent-escape', join(jail.workspace, 'escdang'));
      fs.symlinkSync(join(outside.workspace, 'sub'), join(jail.workspace, 'escape'));
      expect(() => assertInsideJail(jail.jailRoot, '/', true)).toThrow(/oracle guard/u);
      expect(() => assertInsideJail(jail.jailRoot, '/tmp', true)).toThrow(/oracle guard/u);
      expect(() => assertInsideJail(jail.jailRoot, jail.jailRoot, true)).toThrow(/oracle guard/u);
      expect(() => assertInsideJail(jail.jailRoot, join(jail.workspace, 'esc'), true)).toThrow(
        /oracle guard/u,
      );
      expect(() => assertInsideJail(jail.jailRoot, join(jail.workspace, 'esc/x'), false)).toThrow(
        /oracle guard/u,
      );
      expect(() => assertInsideJail(jail.jailRoot, join(jail.workspace, 'escdang'), true)).toThrow(
        /oracle guard/u,
      );
      expect(() =>
        assertInsideJail(jail.jailRoot, `${jail.workspace}/escape/../victim`, false),
      ).toThrow(/oracle guard/u);
      expect(() =>
        assertInsideJail(jail.jailRoot, `${jail.workspace}/escape/../victim`, true),
      ).toThrow(/oracle guard/u);
    } finally {
      jail.cleanup();
      outside.cleanup();
    }
  });
});

describe('sandbox writeFile/remove: create and remove rules as Node', () => {
  it('writeFile: a link to the parent of /workspace names the root', async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile('make.cjs', MAKE);
      expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      const result = await outcome(() => sb.writeFile('lup', 'X'));
      expect(result.code).toBe(rootOracle.host['writeFile /']);
    } finally {
      await sb.destroy();
    }
  });

  it('writeFile: link bodies naming a directory (live guarded oracle) and root shapes (unshare fixture)', async () => {
    const jail = createOracleJail('isolate-host-declared-');
    const dir = jail.workspace;
    const node: string[] = [];
    const sandbox: string[] = [];
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      for (const p of ['fs', 'ds'] as const)
        node.push(`${p} ${(await outcome(() => jail.write(`${dir}/${p}`, 'X'))).code}`);
      for (const p of ['root', '/', '/.', '/..'] as const)
        node.push(`${p} ${rootOracle.host[`writeFile ${p}`]}`);
    } finally {
      jail.cleanup();
    }
    const sb = await createSandbox();
    try {
      await sb.writeFile('make.cjs', MAKE);
      expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      for (const p of ['fs', 'ds', 'root', '/', '/.', '/..'] as const) {
        const res = await outcome(() => sb.writeFile(p, 'X'));
        assertNoHostLeak(res.message);
        sandbox.push(`${p} ${res.code}`);
      }
    } finally {
      await sb.destroy();
    }
    expect(node).toEqual([
      'fs EISDIR',
      'ds EISDIR',
      'root EISDIR',
      '/ EISDIR',
      '/. EISDIR',
      '/.. EISDIR',
    ]);
    expect(sandbox).toEqual(node);
  }, 60_000);

  it('remove of a final `..`: what is left of `deep` (live guarded oracle)', async () => {
    const left = { node: [] as string[], sandbox: [] as string[] };
    for (const p of REMOVES) {
      const jail = createOracleJail('isolate-host-declared-');
      const dir = jail.workspace;
      try {
        fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
        execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
        const r = (await outcome(() => jail.remove(`${dir}/${p}`))).code;
        left.node.push(
          `${p} ${r} ${fs.existsSync(`${dir}/deep`) ? fs.readdirSync(`${dir}/deep`).sort().join(',') || '(empty)' : 'GONE'}`,
        );
      } finally {
        jail.cleanup();
      }
      const sb = await createSandbox();
      try {
        await sb.writeFile('make.cjs', MAKE);
        expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
        const r = (await outcome(() => sb.remove(p))).code;
        const deep = (await outcome(() => sb.list('deep'))).code;
        left.sandbox.push(
          `${p} ${r} ${
            deep === 'ok'
              ? (await sb.list('deep'))
                  .map((e) => e.name)
                  .sort()
                  .join(',') || '(empty)'
              : 'GONE'
          }`,
        );
      } finally {
        await sb.destroy();
      }
    }
    expect(left.node).toEqual(['L/.. ok (empty)', 'deep/sub/.. ok (empty)']);
    expect(left.sandbox).toEqual(left.node);
  }, 60_000);
});

describe('generated sandbox host-op matrix (ops × path shapes × states)', () => {
  const nodeCodes = new Map<string, string>();
  const sbCodes = new Map<string, string>();

  async function runHostOpOnNode(op: HostOp, shape: string): Promise<string> {
    const jail = createOracleJail('isolate-host-matrix-');
    const dir = jail.workspace;
    try {
      fs.writeFileSync(join(dir, 'make.cjs'), MAKE);
      execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
      const target = `${dir}/${shape}`;
      const res = await outcome(() => {
        if (op === 'writeFile') jail.write(target, 'X');
        else if (op === 'readFile') fs.readFileSync(target);
        else if (op === 'list') fs.readdirSync(target);
        else jail.remove(target);
      });
      return res.code;
    } finally {
      jail.cleanup();
    }
  }

  async function runHostOpOnSandbox(sb: Sandbox, op: HostOp, shape: string): Promise<string> {
    const res = await outcome(() => {
      if (op === 'writeFile') return sb.writeFile(shape, 'X');
      if (op === 'readFile') return sb.readFile(shape);
      if (op === 'list') return sb.list(shape);
      return sb.remove(shape);
    });
    assertNoHostLeak(res.message);
    return res.code;
  }

  it('runs every in-jail host op × shape against live guarded Node', async () => {
    // Capture one clean sandbox template snapshot via exec once, then restore fresh sandboxes cheaply.
    const seed = await createSandbox();
    let snap: Uint8Array;
    try {
      await seed.writeFile('make.cjs', MAKE);
      expect(await seed.exec('make.cjs')).toMatchObject({ exitCode: 0 });
      await seed.remove('make.cjs');
      snap = await (seed as unknown as { snapshot(): Promise<Uint8Array> }).snapshot();
    } finally {
      await seed.destroy();
    }
    const createFromSnap = (): Promise<Sandbox> =>
      (
        pkg as unknown as { createSandbox(o: { snapshot: Uint8Array }): Promise<Sandbox> }
      ).createSandbox({ snapshot: snap });

    for (const op of HOST_OPS) {
      for (const shape of IN_JAIL_SHAPES) {
        const key = `${op} ${shape}`;
        nodeCodes.set(key, await runHostOpOnNode(op, shape));
        const sb = await createFromSnap();
        try {
          sbCodes.set(key, await runHostOpOnSandbox(sb, op, shape));
        } finally {
          await sb.destroy();
        }
      }
    }

    for (const shape of ROOT_SHAPES) {
      for (const op of HOST_OPS) {
        const key = `${op} ${shape}`;
        if (rootOracle.host[key] === undefined) continue;
        nodeCodes.set(key, rootOracle.host[key] as string);
        const sb = await createFromSnap();
        try {
          sbCodes.set(key, await runHostOpOnSandbox(sb, op, shape));
        } finally {
          await sb.destroy();
        }
      }
    }

    // Sandbox-own contracts (main-pinned): empty string and removing a link to the root.
    const pinned: readonly [HostOp, string, string][] = [
      ['writeFile', '', 'ERR_INVALID_ARG_VALUE'],
      ['readFile', '', 'ERR_INVALID_ARG_VALUE'],
      ['list', '', 'ERR_INVALID_ARG_VALUE'],
      ['remove', '', 'ERR_INVALID_ARG_VALUE'],
      ['remove', 'root', 'ok'],
    ];
    for (const [op, shape, expected] of pinned) {
      const key = `${op} ${JSON.stringify(shape)}`;
      nodeCodes.set(key, expected);
      const sb = await createFromSnap();
      try {
        const before = shape === 'root' ? await sb.list() : undefined;
        sbCodes.set(key, await runHostOpOnSandbox(sb, op, shape));
        if (before) {
          expect(before.some((entry) => entry.name === 'root')).toBe(true);
          expect(await sb.list()).toEqual(before.filter((entry) => entry.name !== 'root'));
          expect(Buffer.from(await sb.readFile('deep/sub/s')).toString()).toBe('sub');
          expect(Buffer.from(await sb.readFile('/sib')).toString()).toBe('SIB');
        }
      } finally {
        await sb.destroy();
      }
    }
  }, 120_000);

  for (const op of HOST_OPS) {
    for (const shape of IN_JAIL_SHAPES) {
      const key = `${op} ${shape}`;
      it(`host ${key}`, () => {
        expect(sbCodes.get(key)).toBe(nodeCodes.get(key));
      });
    }
  }

  for (const shape of ROOT_SHAPES) {
    for (const op of HOST_OPS) {
      const key = `${op} ${shape}`;
      if (rootOracle.host[key] === undefined) continue;
      it(`host root ${key}`, () => {
        expect(sbCodes.get(key)).toBe(nodeCodes.get(key));
      });
    }
  }

  for (const [op, shape] of [
    ['writeFile', ''],
    ['readFile', ''],
    ['list', ''],
    ['remove', ''],
    ['remove', 'root'],
  ] as const) {
    const key = `${op} ${JSON.stringify(shape)}`;
    it(`host contract ${key}`, () => {
      expect(sbCodes.get(key)).toBe(nodeCodes.get(key));
    });
  }

  // Sandbox contract on main 92efd5ea6. Each spelling starts with its own populated virtual root.
  for (const shape of ['/', '//', '/.', '/..', '//./', '///..//', '/./.././..']) {
    it(`host contract remove ${JSON.stringify(shape)}`, async () => {
      const sb = await createSandbox();
      try {
        await sb.writeFile('file', 'F');
        const result = await outcome(() => sb.remove(shape));
        expect({ code: result.code, left: await sb.list('/') }).toEqual({ code: 'ok', left: [] });
      } finally {
        await sb.destroy();
      }
    });
  }

  for (const [shape, code] of [
    ['/lost/..', 'ENOENT'],
    ['/workspace/file/..', 'ENOTDIR'],
  ] as const) {
    it(`host contract remove walks ${shape} before taking '..'`, async () => {
      const sb = await createSandbox();
      try {
        await sb.writeFile('file', 'F');
        expect((await outcome(() => sb.remove(shape))).code).toBe(code);
        expect(Buffer.from(await sb.readFile('file')).toString()).toBe('F');
      } finally {
        await sb.destroy();
      }
    });
  }
});

describe('generated guest exec matrix (node:fs ops × path shapes × states)', () => {
  const GUEST_IN_JAIL_SHAPES = ['', ...IN_JAIL_SHAPES] as const;
  let nodeInJail: Record<string, { code: string; msg: string }> = {};
  let guestInJail: Record<string, { code: string; msg: string }> = {};
  let guestRoot: Record<string, { code: string; msg: string }> = {};

  it('runs guest exec matrix against live guarded Node (in-jail) and unshare fixture (root)', async () => {
    nodeInJail = runGuestOracleInJail(GUEST_IN_JAIL_SHAPES);

    const sb = await createSandbox();
    try {
      await sb.writeFile('run.cjs', guestMatrixProgram(GUEST_IN_JAIL_SHAPES));
      const r1 = await sb.exec('run.cjs');
      expect(r1.exitCode).toBe(0);
      guestInJail = JSON.parse(r1.stdout) as Record<string, { code: string; msg: string }>;

      await sb.writeFile('run-root.cjs', guestMatrixProgram(ROOT_SHAPES));
      const r2 = await sb.exec('run-root.cjs');
      expect(r2.exitCode).toBe(0);
      guestRoot = JSON.parse(r2.stdout) as Record<string, { code: string; msg: string }>;
    } finally {
      await sb.destroy();
    }
  }, 120_000);

  for (const shape of GUEST_IN_JAIL_SHAPES) {
    for (const op of GUEST_OPS) {
      const key = `${op} ${shape}`;
      it(`guest ${key}`, () => {
        expect(guestInJail[key]?.code).toBe(nodeInJail[key]?.code);
        assertNoHostLeak(guestInJail[key]?.msg ?? '');
      });
    }
  }

  for (const shape of ROOT_SHAPES) {
    for (const op of GUEST_OPS) {
      const key = `${op} ${shape}`;
      it(`guest root ${key}`, () => {
        expect(guestRoot[key]?.code).toBe(rootOracle.guest[key]);
        assertNoHostLeak(guestRoot[key]?.msg ?? '');
      });
    }
  }
});
