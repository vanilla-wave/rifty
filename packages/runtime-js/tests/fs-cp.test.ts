/** `cp` over a file an fd is open on, over each store a runtime-js realm has (the OPFS one is the owner's). */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FsSync } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';
import {
  cpIdentity,
  cpIdentityNode,
  cpIdentityRifty,
  cpReplacedFd,
  cpReplacedFdNode,
  cpReplacedFdRifty,
} from '../../../tools/node-parity-runner/cases/fs/cp-replaced-fd-program.ts';
import { resetSyncMirror, setSyncMirror } from '../src/builtins/fs-sync-mirror.ts';
import fs from '../src/builtins/fs.ts';
import { installRuntimeJsFsHandlers } from '../src/ipc/fs-handlers.ts';
import { createTestSyncRpcFs } from '../src/ipc/sync-rpc-fs-test-api.ts';

const enc = new TextEncoder();
afterEach(() => resetSyncMirror());

function memory(): FsSync {
  const store = new MemoryFsSync();
  store.mkdirSync('/workspace', { recursive: true });
  return store;
}
function overRpc(): FsSync {
  const owner = memory();
  const handlers = new Map<string, (payload: unknown) => unknown>();
  installRuntimeJsFsHandlers(
    { register: (m: string, h: (p: unknown) => unknown) => handlers.set(m, h) } as never,
    () => owner,
  );
  return createTestSyncRpcFs((method, payload) => handlers.get(method)!(payload));
}
async function run(source: string): Promise<string> {
  let out = '';
  const console = {
    log: (...args: unknown[]) => {
      out += `${args.join(' ')}\n`;
    },
  };
  const program = source.replace('(async () =>', 'return (async () =>');
  await new Function('require', 'console', 'Buffer', program)(() => fs, console, Buffer);
  return out;
}

it('live Node keeps the unlinked file, and makes a new one', () => {
  for (const [code, stdout] of [
    [cpReplacedFd, cpReplacedFdNode],
    [cpIdentity, cpIdentityNode],
  ] as const) {
    const cwd = mkdtempSync(join(tmpdir(), 'cp-replaced-fd-'));
    try {
      expect(execFileSync(process.execPath, ['-e', code], { cwd, encoding: 'utf8' })).toBe(stdout);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
});

for (const [name, store] of [
  ['memory', memory],
  ['sync-RPC', overRpc],
] as const)
  it(`${name}: the fd is ENOENT, never the new file; its identity stays (declared)`, async () => {
    setSyncMirror(store());
    expect(await run(cpIdentity)).toBe(cpIdentityRifty);
    expect(await run(cpReplacedFd)).toBe(cpReplacedFdRifty);
  });

it('an fd on a path the copied names only prefix, and one on the source, stay', () => {
  const store = memory();
  setSyncMirror(store);
  for (const path of ['/s', '/t', '/tail'])
    store.writeFileSync(path, new Uint8Array([path.length]));
  const size = (fd: number) => fs.fstatSync(fd).size;
  const [source, tail] = [fs.openSync('/s', 'r'), fs.openSync('/tail', 'r')];
  fs.cpSync('/s', '/t');
  expect([size(source), size(tail)]).toEqual([1, 1]);
});

it('a tree copied into the root: the fd on a file there', () => {
  const store = memory();
  setSyncMirror(store);
  store.mkdirSync('/s', {});
  store.writeFileSync('/s/f', new Uint8Array(1));
  store.writeFileSync('/f', new Uint8Array(2));
  const fd = fs.openSync('/f', 'r');
  fs.cpSync('/s', '/', { recursive: true, filter: () => true });
  expect(() => fs.fstatSync(fd)).toThrow('ENOENT');
});

it('only the overwritten files: not one the source has no file for, not a skipped one', async () => {
  const store = memory();
  setSyncMirror(store);
  for (const dir of ['/s', '/t', '/s/d']) store.mkdirSync(dir, {});
  for (const path of ['/s/over', '/s/skip', '/t/over', '/t/skip', '/t/own', '/t/d'])
    store.writeFileSync(path, enc.encode(path));
  const fds = ['/t/over', '/t/skip', '/t/own', '/t/d'].map((path) => fs.openSync(path, 'r'));
  const seen = () =>
    fds.map((fd) => {
      try {
        return fs.readFileSync(fd, 'utf8');
      } catch (e) {
        return (e as NodeJS.ErrnoException).code;
      }
    });
  fs.cpSync('/s', '/t', {
    recursive: true,
    filter: (src) => src !== '/s/skip' && src !== '/s/d',
  });
  expect(seen()).toEqual(['ENOENT', '/t/skip', '/t/own', '/t/d']);
  store.rmSync('/s/d', { recursive: true });
  const again = fs.openSync('/t/over', 'r');
  await fs.promises.cp('/s', '/t', { recursive: true });
  expect(() => fs.fstatSync(again)).toThrow('ENOENT');
});

it('a file copied onto itself is refused and keeps its bytes and its fd (Node: ERR_FS_CP_EINVAL)', async () => {
  const store = memory();
  setSyncMirror(store);
  store.writeFileSync('/f', enc.encode('self'));
  const fd = fs.openSync('/f', 'r');
  expect(() => fs.cpSync('/f', '/f')).toThrow(
    expect.objectContaining({ code: 'ERR_FS_CP_EINVAL' }),
  );
  await expect(fs.promises.cp('/f', '/f', { preserveTimestamps: true })).rejects.toMatchObject({
    code: 'ERR_FS_CP_EINVAL',
  });
  expect(fs.readFileSync(fd, 'utf8')).toBe('self');
});

it('a new fd on the replaced path is the new file', () => {
  const store = memory();
  setSyncMirror(store);
  store.writeFileSync('/a', enc.encode('A'));
  store.writeFileSync('/b', enc.encode('B'));
  const old = fs.openSync('/b', 'r+');
  fs.cpSync('/a', '/b');
  const fresh = fs.openSync('/b', 'r+');
  fs.cpSync('/b', '/c');
  expect(fs.readFileSync(fresh, 'utf8')).toBe('A');
  expect(() => fs.writeSync(old, 'X', 0)).toThrow('ENOENT');
  fs.closeSync(old);
});
