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

/** Runs the guest-side matrix inside `cwd` (fresh tree per op × shape, with a guest-created link). */
function guestMatrixProgram(shapes: readonly string[], jailRoot: string | null): string {
  return `const fs = require('node:fs');
const path = require('node:path');
const C = fs.constants;
const SHAPES = ${JSON.stringify(shapes)};
const JAIL = ${JSON.stringify(jailRoot)};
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
function assertInJail(raw, followLast) {
  if (!JAIL || raw === '') return;
  const full = path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
  const slashed = full.length > 1 && full.endsWith('/');
  const trimmed = full.replace(/\\/+$/, '') || '/';
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  const follow = followLast || slashed || base === '' || base === '.' || base === '..';
  const resolvePrefix = (p) => {
    const abs = path.resolve(p);
    const tail = [];
    let cur = abs;
    while (cur !== '/') {
      try {
        const real = fs.realpathSync(cur);
        return tail.length === 0 ? real : path.resolve(real, ...tail.reverse());
      } catch {
        const idx = cur.lastIndexOf('/');
        tail.push(cur.slice(idx + 1));
        cur = idx <= 0 ? '/' : cur.slice(0, idx);
      }
    }
    return path.resolve('/', ...tail.reverse());
  };
  let target;
  if (follow) target = resolvePrefix(trimmed);
  else {
    const idx = trimmed.lastIndexOf('/');
    const parentRaw = idx <= 0 ? '/' : trimmed.slice(0, idx);
    target = path.resolve(resolvePrefix(parentRaw), base);
  }
  if (target === JAIL || !target.startsWith(JAIL + '/')) {
    throw new Error('ORACLE_JAIL_ESCAPE: ' + raw + ' -> ' + target);
  }
}
const root = process.cwd();
const out = {};
let n = 0;
for (const shape of SHAPES) {
  for (const op of Object.keys(OPS)) {
    if (!JAIL) {
      try { fs.rmSync('/above', { recursive: true, force: true }); } catch {}
    }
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
      if (op === 'openW' || op === 'openRC' || op === 'openWx' || op === 'writeFile') assertInJail(shape, true);
      else if (op === 'unlink' || op === 'rmdir' || op === 'renameFrom' || op === 'renameTo') assertInJail(shape, false);
      OPS[op](shape);
    } catch (e) {
      if (String(e && e.message).startsWith('ORACLE_JAIL_ESCAPE')) throw e;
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

describe('oracle jail guard rejects escapes', () => {
  it('throws for /, /tmp, jail root itself, and a symlink pointing outside the jail', () => {
    const jail = createOracleJail('isolate-host-guard-');
    try {
      fs.symlinkSync('/', join(jail.workspace, 'esc'));
      fs.symlinkSync('/nonexistent-escape', join(jail.workspace, 'escdang'));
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
    } finally {
      jail.cleanup();
    }
  });
});

describe('sandbox writeFile/remove: create and remove rules as Node', () => {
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

    // Sandbox-own contracts (main-pinned): empty string and removing mount root / root-link.
    const pinned: readonly [HostOp, string, string][] = [
      ['writeFile', '', 'ERR_INVALID_ARG_VALUE'],
      ['readFile', '', 'ERR_INVALID_ARG_VALUE'],
      ['list', '', 'ERR_INVALID_ARG_VALUE'],
      ['remove', '', 'ERR_INVALID_ARG_VALUE'],
      ['remove', '/', 'ok'],
      ['remove', '/.', ''],
      ['remove', '/..', 'ENOTEMPTY'],
      ['remove', 'root', 'ok'],
    ];
    for (const [op, shape, expected] of pinned) {
      const key = `${op} ${JSON.stringify(shape)}`;
      nodeCodes.set(key, expected);
      const sb = await createFromSnap();
      try {
        sbCodes.set(key, await runHostOpOnSandbox(sb, op, shape));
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
    ['remove', '/'],
    ['remove', '/.'],
    ['remove', '/..'],
    ['remove', 'root'],
  ] as const) {
    const key = `${op} ${JSON.stringify(shape)}`;
    it(`host contract ${key}`, () => {
      expect(sbCodes.get(key)).toBe(nodeCodes.get(key));
    });
  }
});

describe('generated guest exec matrix (node:fs ops × path shapes × states)', () => {
  const GUEST_IN_JAIL_SHAPES = ['', ...IN_JAIL_SHAPES] as const;
  let nodeInJail: Record<string, { code: string; msg: string }> = {};
  let guestInJail: Record<string, { code: string; msg: string }> = {};
  let guestRoot: Record<string, { code: string; msg: string }> = {};

  it('runs guest exec matrix against live guarded Node (in-jail) and unshare fixture (root)', async () => {
    const jail = createOracleJail('isolate-host-guest-matrix-');
    try {
      const prog = guestMatrixProgram(GUEST_IN_JAIL_SHAPES, jail.jailRoot);
      const progPath = join(jail.workspace, 'run.cjs');
      fs.writeFileSync(progPath, prog);
      const rawNode = execFileSync(process.execPath, [progPath], {
        cwd: jail.workspace,
        encoding: 'utf8',
      });
      nodeInJail = JSON.parse(rawNode) as Record<string, { code: string; msg: string }>;
    } finally {
      jail.cleanup();
    }

    const sb = await createSandbox();
    try {
      await sb.writeFile('run.cjs', guestMatrixProgram(GUEST_IN_JAIL_SHAPES, null));
      const r1 = await sb.exec('run.cjs');
      expect(r1.exitCode).toBe(0);
      guestInJail = JSON.parse(r1.stdout) as Record<string, { code: string; msg: string }>;

      await sb.writeFile('run-root.cjs', guestMatrixProgram(ROOT_SHAPES, null));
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
