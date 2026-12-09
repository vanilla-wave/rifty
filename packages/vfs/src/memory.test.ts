import { describe, expect, it } from 'vitest';
import { VfsError } from './errors.ts';
import { MemoryVfs } from './memory.ts';
import {
  MemoryFsSync,
  asyncVfs,
  createMemoryFs,
  resetSyncMirror,
  setSyncMirror,
  syncMirror,
  syncStore,
} from './sync-mirror.ts';

describe('MemoryVfs', () => {
  it('writes and reads files', async () => {
    const fs = new MemoryVfs();
    await fs.writeFile('/hello.txt', 'world');
    expect(await fs.readFileText('/hello.txt')).toBe('world');
  });

  it('readFile returns Uint8Array', async () => {
    const fs = new MemoryVfs();
    await fs.writeFile('/bin', new Uint8Array([1, 2, 3]));
    const data = await fs.readFile('/bin');
    expect(data).toBeInstanceOf(Uint8Array);
    expect(Array.from(data)).toEqual([1, 2, 3]);
  });

  it('mkdir recursive creates parents', async () => {
    const fs = new MemoryVfs();
    await fs.mkdir('/a/b/c', { recursive: true });
    expect((await fs.stat('/a/b/c')).isDirectory).toBe(true);
    expect((await fs.stat('/a/b')).isDirectory).toBe(true);
    expect((await fs.stat('/a')).isDirectory).toBe(true);
  });

  it('mkdir non-recursive throws if parent missing', async () => {
    const fs = new MemoryVfs();
    await expect(fs.mkdir('/missing/leaf')).rejects.toThrow(VfsError);
  });

  it('writeFile into missing dir throws ENOENT', async () => {
    const fs = new MemoryVfs();
    await expect(fs.writeFile('/no/such/file', 'x')).rejects.toThrow(/ENOENT/);
  });

  it('readdir lists children sorted', async () => {
    const fs = new MemoryVfs();
    await fs.mkdir('/root', { recursive: true });
    await fs.writeFile('/root/b.txt', 'b');
    await fs.writeFile('/root/a.txt', 'a');
    await fs.mkdir('/root/sub', { recursive: true });
    const entries = await fs.readdir('/root');
    expect(entries.map((e) => e.name)).toEqual(['a.txt', 'b.txt', 'sub']);
    expect(entries.find((e) => e.name === 'sub')?.isDirectory).toBe(true);
  });

  it('readdir dirent cache invalidates on create / unlink / kind change (perf audit 2026-06-05)', async () => {
    const fs = new MemoryVfs();
    await fs.mkdir('/root', { recursive: true });
    await fs.writeFile('/root/a.txt', 'a');
    // Fill the cache.
    expect((await fs.readdir('/root')).map((e) => e.name)).toEqual(['a.txt']);
    // CREATE: a new child must appear (cache must have invalidated).
    await fs.writeFile('/root/b.txt', 'b');
    expect((await fs.readdir('/root')).map((e) => e.name)).toEqual(['a.txt', 'b.txt']);
    // UNLINK: a removed child must disappear.
    await fs.rm('/root/a.txt');
    expect((await fs.readdir('/root')).map((e) => e.name)).toEqual(['b.txt']);
    // KIND CHANGE: replace the file `b.txt` with a directory of the same name.
    // The cached dirent must flip isDirectory false -> true, not stay stale.
    await fs.rm('/root/b.txt');
    await fs.mkdir('/root/b.txt', { recursive: true });
    const after = await fs.readdir('/root');
    expect(after.map((e) => e.name)).toEqual(['b.txt']);
    expect(after.find((e) => e.name === 'b.txt')?.isDirectory).toBe(true);
  });

  it('stat returns sizes for files and 0 for dirs', async () => {
    const fs = new MemoryVfs();
    await fs.writeFile('/x', 'hello');
    expect((await fs.stat('/x')).size).toBe(5);
    expect((await fs.stat('/')).isDirectory).toBe(true);
  });

  it('rm recursive removes a directory tree', async () => {
    const fs = new MemoryVfs();
    await fs.mkdir('/a/b/c', { recursive: true });
    await fs.writeFile('/a/b/c/x.txt', 'x');
    await fs.rm('/a', { recursive: true });
    expect(await fs.exists('/a')).toBe(false);
  });

  it('rm non-recursive on non-empty dir throws ENOTEMPTY (Node parity)', async () => {
    const fs = new MemoryVfs();
    await fs.mkdir('/a', { recursive: true });
    await fs.writeFile('/a/x', 'x');
    await expect(fs.rm('/a')).rejects.toMatchObject({
      name: 'VfsError',
      code: 'ENOTEMPTY',
    });
  });

  it('rm force ignores missing', async () => {
    const fs = new MemoryVfs();
    await expect(fs.rm('/nope', { force: true })).resolves.toBeUndefined();
  });

  it('rejects relative paths loudly — silent root-anchoring masked cwd bugs (review 2026-07-05)', async () => {
    const fs = new MemoryVfs();
    await expect(fs.writeFile('./foo/../bar.txt', 'x')).rejects.toThrow(/absolute/);
    await expect(fs.exists('bar.txt')).rejects.toThrow(/absolute/);
    await expect(fs.readFile('foo/bar.txt')).rejects.toThrow(/absolute/);
    // Dot-segments in an ABSOLUTE path still normalise fine.
    await fs.writeFile('/foo/../bar.txt', 'normalised');
    expect(await fs.readFileText('/bar.txt')).toBe('normalised');
  });

  describe('openReadable', () => {
    async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array[]> {
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      return chunks;
    }

    function concat(chunks: Uint8Array[]): Uint8Array {
      const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.byteLength;
      }
      return out;
    }

    it('reads a small file in a single chunk under default chunkSize', async () => {
      const fs = new MemoryVfs();
      const bytes = new Uint8Array(200);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i & 0xff;
      await fs.writeFile('/a.txt', bytes);
      const stream = await fs.openReadable('/a.txt');
      const chunks = await collect(stream);
      expect(chunks.length).toBe(1);
      expect(chunks[0]?.byteLength).toBe(200);
      expect(Array.from(concat(chunks))).toEqual(Array.from(bytes));
    });

    it('splits a file across multiple chunks when chunkSize is smaller', async () => {
      const fs = new MemoryVfs();
      const bytes = new Uint8Array(64);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i;
      await fs.writeFile('/big.bin', bytes);
      const stream = await fs.openReadable('/big.bin', { chunkSize: 16 });
      const chunks = await collect(stream);
      expect(chunks.length).toBe(4);
      for (const c of chunks) expect(c.byteLength).toBe(16);
      expect(Array.from(concat(chunks))).toEqual(Array.from(bytes));
    });

    it('honors start and end byte offsets', async () => {
      const fs = new MemoryVfs();
      const bytes = new Uint8Array(20);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i;
      await fs.writeFile('/sub.txt', bytes);
      const stream = await fs.openReadable('/sub.txt', { start: 5, end: 10 });
      const chunks = await collect(stream);
      const out = concat(chunks);
      expect(out.byteLength).toBe(5);
      expect(Array.from(out)).toEqual([5, 6, 7, 8, 9]);
    });

    it('rejects a non-positive chunkSize instead of looping the pull forever (review 2026-07-05)', async () => {
      const fs = new MemoryVfs();
      await fs.writeFile('/loop.txt', 'x');
      await expect(fs.openReadable('/loop.txt', { chunkSize: 0 })).rejects.toThrow(RangeError);
      await expect(fs.openReadable('/loop.txt', { chunkSize: -8 })).rejects.toThrow(RangeError);
      await expect(fs.openReadable('/loop.txt', { chunkSize: 1.5 })).rejects.toThrow(RangeError);
    });

    it('rejects negative or inverted start/end windows instead of subarray-from-the-end reads', async () => {
      const fs = new MemoryVfs();
      await fs.writeFile('/win.txt', 'abcdef');
      await expect(fs.openReadable('/win.txt', { start: -2 })).rejects.toThrow(RangeError);
      await expect(fs.openReadable('/win.txt', { end: -1 })).rejects.toThrow(RangeError);
      await expect(fs.openReadable('/win.txt', { start: 4, end: 2 })).rejects.toThrow(RangeError);
    });

    it('rejects with ENOENT for missing file', async () => {
      const fs = new MemoryVfs();
      await expect(fs.openReadable('/missing')).rejects.toMatchObject({
        name: 'VfsError',
        code: 'ENOENT',
      });
    });

    it('rejects with EISDIR for a directory', async () => {
      const fs = new MemoryVfs();
      await fs.mkdir('/dir', { recursive: true });
      await expect(fs.openReadable('/dir')).rejects.toMatchObject({
        name: 'VfsError',
        code: 'EISDIR',
      });
    });
  });
});

describe('setSyncMirror pairs the async view explicitly (F6)', () => {
  it('installs the async view when passed via options', () => {
    const { vfs, fsSync } = createMemoryFs();
    setSyncMirror(fsSync, { async: vfs });
    // The realm's views resolve links over the stores it was given (ADR-0596).
    expect(syncStore()).toBe(fsSync);
    expect((asyncVfs() as unknown as { store: unknown }).store).toBe(vfs);
    resetSyncMirror();
  });

  it('leaves the async view null when no async option is supplied', () => {
    const fsSync = new MemoryFsSync();
    setSyncMirror(fsSync);
    expect(syncStore()).toBe(fsSync);
    expect(asyncVfs()).toBeNull();
    resetSyncMirror();
  });
});

describe('MemoryBackend is private to its wrappers (F6)', () => {
  it('does not expose `.backend` on MemoryVfs', () => {
    const vfs = new MemoryVfs();
    // `backend` was previously a public `readonly` field; F6 of the
    // 2026-05-26 architecture audit moved it to a private slot. The cast
    // below is the only way a runtime check can probe the absence of the
    // field; the @ts-expect-error one line above is the compile-time test.
    // @ts-expect-error — .backend must not exist on the public type
    const leaked = vfs.backend;
    expect(leaked).toBeUndefined();
  });

  it('does not expose `.backend` on MemoryFsSync', () => {
    const fsSync = new MemoryFsSync();
    // @ts-expect-error — .backend must not exist on the public type
    const leaked = fsSync.backend;
    expect(leaked).toBeUndefined();
  });
});

describe('MemoryFsSync.utimes (ADR-0029)', () => {
  it('updates stat.mtime to the supplied mtime in ms', () => {
    const { fsSync } = createMemoryFs();
    fsSync.writeFileSync('/a', new Uint8Array([1]));
    fsSync.utimes('/a', 1000, 2000);
    expect(fsSync.statSync('/a').mtime).toBe(2000);
  });

  it('updates mtime independently of atime', () => {
    const { fsSync } = createMemoryFs();
    fsSync.writeFileSync('/a', new Uint8Array([1]));
    fsSync.utimes('/a', 5000, 9999);
    expect(fsSync.statSync('/a').mtime).toBe(9999);
  });

  it('throws VfsError ENOENT for non-existent paths', () => {
    const fsSync = new MemoryFsSync();
    expect(() => fsSync.utimes('/missing', 1, 2)).toThrow(VfsError);
    try {
      fsSync.utimes('/missing', 1, 2);
    } catch (err) {
      expect((err as VfsError).code).toBe('ENOENT');
    }
  });

  it('works on directories too', () => {
    const fsSync = new MemoryFsSync();
    fsSync.mkdirSync('/d', { recursive: true });
    fsSync.utimes('/d', 100, 200);
    expect(fsSync.statSync('/d').mtime).toBe(200);
  });
});

describe('MemoryFsSync.statSyncOrNull (ADR-0083)', () => {
  it('returns a stat for a present file and null for a miss (no throw)', () => {
    const { fsSync } = createMemoryFs();
    fsSync.writeFileSync('/a.txt', new Uint8Array([1, 2, 3]));
    const present = fsSync.statSyncOrNull('/a.txt');
    expect(present).not.toBeNull();
    expect(present?.isFile).toBe(true);
    expect(present?.isDirectory).toBe(false);
    expect(present?.size).toBe(3);
    expect(fsSync.statSyncOrNull('/missing')).toBeNull();
  });

  it('statSync STILL throws ENOENT on a miss (parity invariant — must not regress)', () => {
    const fsSync = new MemoryFsSync();
    expect(() => fsSync.statSync('/missing')).toThrow(VfsError);
    try {
      fsSync.statSync('/missing');
    } catch (err) {
      expect((err as VfsError).code).toBe('ENOENT');
    }
  });

  it('differentiates directory from file', () => {
    const { fsSync } = createMemoryFs();
    fsSync.mkdirSync('/d', { recursive: true });
    const s = fsSync.statSyncOrNull('/d');
    expect(s?.isFile).toBe(false);
    expect(s?.isDirectory).toBe(true);
  });
});
