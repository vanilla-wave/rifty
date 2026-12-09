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
import { cpSync, fstatSync, openSync, promises, readFileSync, readSync, writeSync } from './fs.ts';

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
        writeFileRangeSync: (path, data, position) =>
          full ? quota() : inner.writeFileRangeSync(path, data, position),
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
    setSyncMirror(
      over(inner, {
        writeFileSync: quota,
        writeFileRangeSync: quota,
        statSync: quota,
        readFileBytesSync: quota,
      }),
    );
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
    // Declared (runtime-js/fs-cp-replaced-file-identity): once the store is called the fd is ENOENT,
    // whatever it answers. Node: the fd reads OLDER (its path is gone: the copy unlinked it first).
    it(`${name}: refused by the store (quota) — loud, the old file stays, its fd is ENOENT`, async () => {
      const inner = store();
      setSyncMirror(over(inner, { cpSync: quota, copyFileSync: quota }));
      const fd = openSync('/t/f', 'r');
      expect(await outcome(copy('/s/f', '/t/f'))).toBe('EDQUOT');
      expect([read(fd), readFileSync('/t/f', 'utf8')]).toEqual(['ENOENT read', 'OLDER']);
    });

    it(`${name}: stopped midway — the replaced file is off its fd, the rest is as before`, async () => {
      const inner = store();
      inner.mkdirSync('/s/z', {});
      inner.rmSync('/t/f', {});
      // A file over a directory after /t/a is copied: EISDIR; `promises.cp` checks each entry first
      // (Node 24: ERR_FS_CP_NON_DIR_TO_DIR; parity fs/cp-check-paths).
      inner.mkdirSync('/t/f', {});
      inner.writeFileSync('/t/z', enc.encode('Z'));
      inner.writeFileSync('/s/g', enc.encode('G-NEW'));
      inner.writeFileSync('/t/g', enc.encode('G-OLD'));
      setSyncMirror(inner);
      const [a, g, z] = [openSync('/t/a', 'r'), openSync('/t/g', 'r'), openSync('/t/z', 'r')];
      const dir = openSync('/t/f', 'r'); // the directory the failing file met: never marked
      expect(await outcome(copy('/s', '/t'))).toBe(
        name === 'cpSync' ? 'EISDIR' : 'ERR_FS_CP_NON_DIR_TO_DIR',
      );
      // /t/a was written over. /t/g was not reached: every cp walk copies file by file (links are
      // copied as links, so no tree goes to the store in one call) and knows.
      expect([read(a), read(g), read(z)]).toEqual(['ENOENT read', 'G-OLD', 'Z']);
      expect(fstatSync(dir).isDirectory()).toBe(true);
      expect([readFileSync('/t/a', 'utf8'), readFileSync('/t/g', 'utf8')]).toEqual([
        'A-NEW',
        'G-OLD',
      ]);
    });

    for (const applied of [false, true])
      it(`${name}: the owner fails ${applied ? 'after' : 'before'} applying — loud, the fd off the file either way`, async () => {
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
        // The copy's outcome is unknown: the fd is ENOENT, also where nothing was applied.
        expect(read(fd)).toBe('ENOENT read');
        expect(readFileSync('/t/f', 'utf8')).toBe(applied ? 'NEW' : 'OLDER');
      });
  }
});

describe('a store error that crossed the transport after the owner applied the copy', () => {
  for (const [name, copy] of [
    ['cpSync file', async () => cpSync('/s/f', '/t/f')],
    ['cpSync file filter', async () => cpSync('/s/f', '/t/f', { filter: () => true })],
    ['promises.cp file', () => promises.cp('/s/f', '/t/f')],
  ] as const)
    it(`${name}: the owner applies, then answers a VfsError: the fd is off the file`, async () => {
      const owner = store();
      const handlers = new Map<string, (payload: unknown) => unknown>();
      installRuntimeJsFsHandlers(
        { register: (m: string, h: (p: unknown) => unknown) => handlers.set(m, h) } as never,
        () => owner,
      );
      setSyncMirror(
        createTestSyncRpcFs((method, payload) => {
          const reply = handlers.get(method)!(payload);
          if (method === 'fs.cp' || method === 'fs.copyFile') throw new VfsError('EIO', '/t/f');
          return reply;
        }),
      );
      const fd = openSync('/t/f', 'r+');
      expect(
        await copy().then(
          () => 'ok',
          (e) => e.code,
        ),
      ).toBe('EIO');
      expect([read(fd), code(() => writeSync(fd, enc.encode('X'), 0, 1, 0))]).toEqual([
        'ENOENT read',
        'ENOENT write',
      ]);
      expect(readFileSync('/t/f', 'utf8')).toBe('NEW');
    });
});

describe('a write lands between the copy and the next fd call (the owner, same realm)', () => {
  const copies: readonly [string, () => Promise<void>][] = [
    ['cpSync file', async () => cpSync('/s/f', '/t/f')],
    ['cpSync tree filter', async () => cpSync('/s', '/t', { recursive: true, filter: () => true })],
    ['promises.cp file', () => promises.cp('/s/f', '/t/f')],
    ['promises.cp tree', () => promises.cp('/s', '/t', { recursive: true })],
  ];
  for (const [name, copy] of copies)
    for (const [written, bytes] of [
      ['/t/f', 'RACE'],
      ['/s/f', 'XEW'],
    ] as const)
      it(`${name}, then ${written} written: the fd reads and writes nothing of the new file`, async () => {
        const owner = store();
        const handlers = new Map<string, (payload: unknown) => unknown>();
        installRuntimeJsFsHandlers(
          { register: (m: string, h: (p: unknown) => unknown) => handlers.set(m, h) } as never,
          () => owner,
        );
        setSyncMirror(
          createTestSyncRpcFs((method, payload) => {
            const reply = handlers.get(method)!(payload);
            if (method === 'fs.cp' || method === 'fs.copyFile')
              owner.writeFileSync(written, enc.encode(bytes));
            return reply;
          }),
        );
        const fd = openSync('/t/f', 'r+');
        await copy();
        const after = readFileSync('/t/f', 'utf8');
        expect([read(fd), code(() => writeSync(fd, enc.encode('W'), 0, 1, 0))]).toEqual([
          'ENOENT read',
          'ENOENT write',
        ]);
        expect(readFileSync('/t/f', 'utf8')).toBe(after);
      });
});
