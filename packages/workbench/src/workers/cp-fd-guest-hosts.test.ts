/**
 * `cp` over a file a guest fd holds, on the Workbench guest's own stack: guest `node:fs` →
 * `ProjectTerminalFsSync` → sync-RPC relay → the owner's handlers → its store. Whatever the owner
 * answers once it was called, the fd never reaches the new file (ADR-0576, PR #520).
 */
import { loadBuiltin } from '@riftydev/io';
import { SyncRpcFsSync, installRuntimeJsFsHandlers } from '@riftydev/runtime-js';
import { VfsError } from '@riftydev/vfs';
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, expect, it } from 'vitest';
import { createGuestLayout } from './guest-layout.ts';
import { ProjectTerminalFsSync } from './project-terminal-namespace.ts';

afterEach(() => resetSyncMirror());

type Fs = {
  openSync(path: string, flags: string): number;
  readFileSync(fd: number, encoding: string): string;
  readFileSync(path: string, encoding: string): string;
  writeSync(fd: number, data: string, position: number): number;
  cpSync(src: string, dst: string, options?: object): void;
  promises: { cp(src: string, dst: string, options?: object): Promise<void> };
};

/** The guest's view over an owner that applies a copy, then throws `VfsError('EIO')`. */
function guest(): { fs: Fs; owner: MemoryFsSync } {
  const owner = new MemoryFsSync();
  owner.mkdirSync('/scratch/s', { recursive: true });
  owner.mkdirSync('/scratch/t', { recursive: true });
  owner.writeFileSync('/scratch/s/f', new TextEncoder().encode('NEW'));
  owner.writeFileSync('/scratch/t/f', new TextEncoder().encode('OLDER'));
  const registry = new Map<
    string,
    { handler: (p: unknown) => unknown; decode?: (p: Uint8Array) => unknown }
  >();
  installRuntimeJsFsHandlers(
    {
      register: (
        method: string,
        handler: (p: unknown) => unknown,
        options?: { decodeBinaryRequest?: (p: Uint8Array) => unknown },
      ) => registry.set(method, { handler, decode: options?.decodeBinaryRequest }),
    } as never,
    () => owner,
  );
  const handle = (method: string, payload: unknown, binary: boolean): unknown => {
    const entry = registry.get(method);
    if (entry === undefined) throw new Error(`missing handler: ${method}`);
    const reply = entry.handler(
      binary && entry.decode ? entry.decode(payload as Uint8Array) : payload,
    );
    if (method === 'fs.cp' || method === 'fs.copyFile') throw new VfsError('EIO', '/scratch/t/f');
    return reply;
  };
  const relay = new SyncRpcFsSync(
    (method, payload) => handle(method, payload, false),
    (method, payload) => handle(method, payload, true),
  );
  setSyncMirror(new ProjectTerminalFsSync(relay, createGuestLayout('/home/project', '/scratch')));
  return { fs: loadBuiltin('fs') as unknown as Fs, owner };
}

const code = (fn: () => unknown): unknown => {
  try {
    return fn();
  } catch (e) {
    return `${(e as NodeJS.ErrnoException).code} ${(e as NodeJS.ErrnoException).syscall}`;
  }
};

for (const [name, copy] of [
  ['cpSync file', async (fs: Fs) => fs.cpSync('/home/project/s/f', '/home/project/t/f')],
  [
    'cpSync tree filter',
    async (fs: Fs) =>
      fs.cpSync('/home/project/s', '/home/project/t', { recursive: true, filter: () => true }),
  ],
  ['promises.cp file', (fs: Fs) => fs.promises.cp('/home/project/s/f', '/home/project/t/f')],
  [
    'promises.cp tree',
    (fs: Fs) => fs.promises.cp('/home/project/s', '/home/project/t', { recursive: true }),
  ],
] as const)
  it(`${name}: the owner applies, then answers EIO — the fd is ENOENT, the new file untouched`, async () => {
    const { fs } = guest();
    const fd = fs.openSync('/home/project/t/f', 'r+');
    expect(
      await copy(fs).then(
        () => 'ok',
        (e) => e.code,
      ),
    ).toBe('EIO');
    expect([
      code(() => fs.readFileSync(fd, 'latin1')),
      code(() => fs.writeSync(fd, 'X', 0)),
    ]).toEqual(['ENOENT read', 'ENOENT write']);
    expect(fs.readFileSync('/home/project/t/f', 'latin1')).toBe('NEW');
  });
