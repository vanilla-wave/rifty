/**
 * Faults of fd writes and `cp` (`docs/process/rules/fault-classes.md`, Storage / sync-RPC): a store
 * that refuses, a tree copy that stops midway, an owner that does not answer. Loud, and no fd is left
 * on a file it did not open.
 */
import { type FsSync, VfsError } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimeJsFsHandlers } from '../ipc/fs-handlers.ts';
import { createTestSyncRpcFs } from '../ipc/sync-rpc-fs-test-api.ts';
import { resetSyncMirror, setSyncMirror } from './fs-sync-mirror.ts';
import { cpSync, openSync, promises, readFileSync, readSync, writeSync } from './fs.ts';

afterEach(() => resetSyncMirror());

const enc = new TextEncoder();
const quota = () => {
  throw new VfsError('EDQUOT', '/t/f');
};
function store(): MemoryFsSync {
  const fs = new MemoryFsSync();
  for (const dir of ['/s', '/t']) fs.mkdirSync(dir, {});
  for (const [path, text] of [
    ['/s/a', 'A-NEW'],
    ['/s/f', 'NEW'],
    ['/t/a', 'A-OLD'],
    ['/t/f', 'OLDER'],
  ] as const)
    fs.writeFileSync(path, enc.encode(text));
  return fs;
}
/** `inner` with some methods replaced. */
const over = (inner: FsSync, methods: Partial<FsSync>): FsSync =>
  new Proxy(inner, {
    get: (target, key) => {
      const value = Reflect.get(methods, key) ?? Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
const code = (fn: () => unknown): unknown => {
  try {
    return fn();
  } catch (e) {
    const { code, message, syscall } = e as NodeJS.ErrnoException;
    return code ? `${code} ${syscall}` : message;
  }
};
const read = (fd: number): unknown =>
  code(() => {
    const b = new Uint8Array(9);
    return new TextDecoder().decode(b.subarray(0, readSync(fd, b, 0, 9, 0)));
  });

describe('fd writes against a store that refuses the write (quota)', () => {
  it('the error is the write; the file and the offset are as before', () => {
    const inner = store();
    let full = true;
    setSyncMirror(
      over(inner, {
        writeFileSync: (path, data) => (full ? quota() : inner.writeFileSync(path, data)),
      }),
    );
    for (const flags of ['r+', 'a+']) {
      inner.writeFileSync('/t/f', enc.encode('OLDER'));
      full = false;
      const fd = openSync('/t/f', flags);
      full = true;
      readSync(fd, new Uint8Array(2), 0, 2, null);
      for (const position of [null, Number.NaN, 1])
        expect(code(() => writeSync(fd, enc.encode('X'), 0, 1, position))).toBe('EDQUOT write');
      expect(read(fd)).toBe('OLDER');
      const next = new Uint8Array(1);
      readSync(fd, next, 0, 1, null);
      expect(new TextDecoder().decode(next)).toBe('D');
    }
  });

  it('a zero-length write asks the store nothing', () => {
    const inner = store();
    setSyncMirror(over(inner, { writeFileSync: quota }));
    const fd = openSync('/t/f', 'r+');
    setSyncMirror(over(inner, { writeFileSync: quota, statSync: quota, readFileBytesSync: quota }));
    expect(code(() => writeSync(fd, enc.encode(''), 0, 0, 10))).toBe(0);
  });
});

describe('cp against a store that fails', () => {
  const copies: readonly [string, (s: string, t: string) => Promise<void>][] = [
    ['cpSync', async (s, t) => cpSync(s, t, { recursive: true, filter: () => true })],
    ['promises.cp', (s, t) => promises.cp(s, t, { recursive: true })],
  ];
  const outcome = (p: Promise<void>) =>
    p.then(
      () => 'ok',
      (e) => e.code ?? e.message,
    );

  for (const [name, copy] of copies) {
    it(`${name}: refused (quota) — loud, the old file and the fd on it stay`, async () => {
      const inner = store();
      setSyncMirror(over(inner, { cpSync: quota, copyFileSync: quota }));
      const fd = openSync('/t/f', 'r');
      expect(await outcome(copy('/s/f', '/t/f'))).toBe('EDQUOT');
      expect([read(fd), readFileSync('/t/f', 'utf8')]).toEqual(['OLDER', 'OLDER']);
    });

    it(`${name}: stopped midway — the replaced file is off its fd, the rest is as before`, async () => {
      const inner = store();
      inner.mkdirSync('/s/z', {});
      inner.rmSync('/t/f', {});
      inner.mkdirSync('/t/f', {}); // a file over a directory: EISDIR after /t/a is copied
      inner.writeFileSync('/t/z', enc.encode('Z'));
      setSyncMirror(inner);
      const [a, z] = [openSync('/t/a', 'r'), openSync('/t/z', 'r')];
      expect(await outcome(copy('/s', '/t'))).toBe('EISDIR');
      expect([read(a), read(z)]).toEqual(['ENOENT read', 'Z']);
      expect(readFileSync('/t/a', 'utf8')).toBe('A-NEW');
    });

    for (const applied of [false, true])
      it(`${name}: the owner fails ${applied ? 'after' : 'before'} applying — loud, no fd on the new file`, async () => {
        const owner = store();
        const handlers = new Map<string, (payload: unknown) => unknown>();
        installRuntimeJsFsHandlers(
          { register: (m: string, h: (p: unknown) => unknown) => handlers.set(m, h) } as never,
          () => owner,
        );
        setSyncMirror(
          createTestSyncRpcFs((method, payload) => {
            const copies = method === 'fs.cp' || method === 'fs.copyFile';
            if (copies && !applied) throw new Error('owner gone');
            const reply = handlers.get(method)!(payload);
            if (copies) throw new Error('owner gone');
            return reply;
          }),
        );
        const fd = openSync('/t/f', 'r');
        expect(await outcome(copy('/s/f', '/t/f'))).toContain('owner gone');
        expect(read(fd)).toBe(applied ? 'ENOENT read' : 'OLDER');
        expect(readFileSync('/t/f', 'utf8')).toBe(applied ? 'NEW' : 'OLDER');
      });
  }
});
