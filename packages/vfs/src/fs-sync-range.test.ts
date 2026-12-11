/**
 * ADR-0576 positional read: `readFileRangeSync` returns exactly the bytes of
 * its range from the store's authority, never the whole file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VfsError } from './errors.ts';
import type { FsSync } from './fs-sync.ts';
import { LayeredFsSync, type TemplateEntry } from './layered-fs-sync.ts';
import { LinkResolvingFsSync } from './links.ts';
import { OpfsFsSync } from './opfs-sync.ts';
import { MemoryFsSync } from './sync-mirror.ts';

/** OPFS root whose disk never answers: the content cache is the only authority reachable. */
function unreachableDisk(): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name: '',
    isSameEntry: () => Promise.resolve(false),
    getFileHandle: () => Promise.reject(new Error('disk not reached')),
    getDirectoryHandle: () => Promise.reject(new Error('disk not reached')),
    removeEntry: () => Promise.reject(new Error('disk not reached')),
    resolve: () => Promise.resolve([]),
    entries: () => {
      throw new Error('disk not reached');
    },
  } as unknown as FileSystemDirectoryHandle;
}

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as VfsError).code ?? (error as Error).name;
  }
  throw new Error('expected a throw');
}

const pattern = (size: number): Uint8Array =>
  Uint8Array.from({ length: size }, (_, index) => (index * 7) % 251);

/** A template holding `/t/a` (bytes 0..99 of `pattern`): the layered store's lower layer. */
function layered(): LayeredFsSync {
  const times = { mtimeMs: 1, atimeMs: 1, ctimeMs: 1, birthtimeMs: 1 };
  const entries = new Map<string, TemplateEntry>([
    ['/', { dir: true, bytes: new Uint8Array(0), mode: 0o755, ...times }],
    ['/t', { dir: true, bytes: new Uint8Array(0), mode: 0o755, ...times }],
    ['/t/a', { dir: false, bytes: pattern(100), mode: 0o644, ...times }],
  ]);
  const names: Record<string, readonly string[]> = { '/': ['t'], '/t': ['a'] };
  return new LayeredFsSync({ get: (p) => entries.get(p), children: (p) => names[p] ?? [] });
}

const backends: ReadonlyArray<[string, () => FsSync]> = [
  ['MemoryFsSync', () => new MemoryFsSync()],
  ['OpfsFsSync', () => new OpfsFsSync(unreachableDisk())],
  ['LayeredFsSync', layered],
];

describe.each(backends)('%s readFileRangeSync (ADR-0576)', (_name, make) => {
  beforeEach(() => vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());

  it('returns exactly [position, min(size, position + length))', () => {
    const fs = make();
    const bytes = pattern(1000);
    fs.writeFileSync('/f.bin', bytes);
    expect(Array.from(fs.readFileRangeSync('/f.bin', 0, 10))).toEqual(
      Array.from(bytes.subarray(0, 10)),
    );
    expect(Array.from(fs.readFileRangeSync('/f.bin', 990, 64))).toEqual(
      Array.from(bytes.subarray(990)),
    );
    expect(fs.readFileRangeSync('/f.bin', 1000, 64).byteLength).toBe(0);
    expect(fs.readFileRangeSync('/f.bin', 5000, 64).byteLength).toBe(0);
    expect(fs.readFileRangeSync('/f.bin', 3, 0).byteLength).toBe(0);
  });

  it('returns a copy of the range: later writes, whole or ranged, leave it', () => {
    const fs = make();
    fs.writeFileSync('/w.bin', new Uint8Array([1, 2, 3, 4]));
    const range = fs.readFileRangeSync('/w.bin', 1, 2);
    fs.writeFileRangeSync('/w.bin', new Uint8Array([7, 7]), 1);
    expect(Array.from(range)).toEqual([2, 3]);
    fs.writeFileSync('/w.bin', new Uint8Array([9, 9]));
    expect(Array.from(range)).toEqual([2, 3]);
    expect(Array.from(fs.readFileRangeSync('/w.bin', 1, 2))).toEqual([9]);
    expect(fs.readFileRangeSync('/w.bin', 2, 2).byteLength).toBe(0);
  });

  it('errors as readFileBytesSync does', () => {
    const fs = make();
    fs.mkdirSync('/dir', { recursive: true });
    fs.writeFileSync('/file', new Uint8Array([1]));
    expect(code(() => fs.readFileRangeSync('/missing', 0, 1))).toBe('ENOENT');
    expect(code(() => fs.readFileRangeSync('/dir', 0, 1))).toBe('EISDIR');
    expect(code(() => fs.readFileRangeSync('/file/child', 0, 1))).toBe('ENOTDIR');
  });

  it.each([
    [-1, 1],
    [0.5, 1],
    [Number.NaN, 1],
    [Number.MAX_SAFE_INTEGER + 1, 1],
    [0, -1],
    [0, 1.5],
  ])('rejects position %s length %s with a TypeError', (position, length) => {
    const fs = make();
    fs.writeFileSync('/f', new Uint8Array([1, 2]));
    expect(() => fs.readFileRangeSync('/f', position, length)).toThrow(TypeError);
  });
});

describe('OpfsFsSync readFileRangeSync reads its content cache, not the disk', () => {
  beforeEach(() => vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());

  it('serves a write before its write-through reached the disk', () => {
    const fs = new OpfsFsSync(unreachableDisk());
    fs.writeFileSync('/fresh.bin', new Uint8Array([5, 6, 7]));
    expect(Array.from(fs.readFileRangeSync('/fresh.bin', 1, 8))).toEqual([6, 7]);
  });
});

describe.each(backends)('%s writeFileRangeSync (ADR-0576 correction 2026-12-09)', (_name, make) => {
  beforeEach(() => vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true));
  afterEach(() => vi.restoreAllMocks());
  const bytes = (fs: FsSync, path: string): number[] => Array.from(fs.readFileBytesSync(path));

  it('writes at a position, at the end for null, zero-fills a gap; returns the end', () => {
    const fs = make();
    fs.writeFileSync('/f', new Uint8Array([1, 2, 3]));
    expect(fs.writeFileRangeSync('/f', new Uint8Array([8, 9]), 1)).toBe(3);
    expect(bytes(fs, '/f')).toEqual([1, 8, 9]);
    expect(fs.writeFileRangeSync('/f', new Uint8Array([4]), null)).toBe(4);
    expect(fs.writeFileRangeSync('/f', new Uint8Array([6]), 6)).toBe(7);
    expect(bytes(fs, '/f')).toEqual([1, 8, 9, 4, 0, 0, 6]);
    const before = fs.statSync('/f');
    expect(fs.writeFileRangeSync('/f', new Uint8Array(0), 20)).toBe(20);
    expect(fs.statSync('/f')).toEqual(before);
  });

  it('owns its bytes: the caller’s array, an earlier read, a later read stay apart', () => {
    const fs = make();
    const data = new Uint8Array([1, 2, 3]);
    fs.writeFileSync('/f', new Uint8Array(0));
    fs.writeFileRangeSync('/f', data, 0);
    data[0] = 99;
    const read = fs.readFileBytesSync('/f');
    fs.writeFileRangeSync('/f', new Uint8Array([5]), 0);
    fs.writeFileRangeSync('/f', new Uint8Array([6]), null);
    expect(Array.from(read)).toEqual([1, 2, 3]);
    expect(bytes(fs, '/f')).toEqual([5, 2, 3, 6]);
  });

  it('a long run of appends holds every byte in order', () => {
    const fs = make();
    fs.writeFileSync('/log', new Uint8Array(0));
    const expected: number[] = [];
    for (let i = 0; i < 300; i++) {
      const chunk = pattern(97 + (i % 13)).map((b) => (b + i) & 255);
      fs.writeFileRangeSync('/log', chunk, i % 2 === 0 ? null : expected.length);
      expected.push(...chunk);
    }
    expect(bytes(fs, '/log')).toEqual(expected);
  });

  it('moves mtime and ctime forward, as writeFileSync does', () => {
    const fs = make();
    fs.writeFileSync('/f', new Uint8Array([1]));
    const before = fs.statSync('/f');
    fs.writeFileRangeSync('/f', new Uint8Array([2]), 1);
    const after = fs.statSync('/f');
    expect(after.mtime).toBeGreaterThan(before.mtime as number);
    expect(after.metadata?.ctime).toBeGreaterThanOrEqual(before.metadata?.ctime as number);
  });

  it('errors on a missing file, a directory, a file as a parent; TypeError on a bad position', () => {
    const fs = make();
    fs.mkdirSync('/dir', { recursive: true });
    fs.writeFileSync('/file', new Uint8Array([1]));
    const one = new Uint8Array([1]);
    expect(code(() => fs.writeFileRangeSync('/missing', one, 0))).toBe('ENOENT');
    expect(code(() => fs.writeFileRangeSync('/dir', one, 0))).toBe('EISDIR');
    expect(code(() => fs.writeFileRangeSync('/file/child', one, 0))).toBe('ENOTDIR');
    for (const position of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => fs.writeFileRangeSync('/file', one, position)).toThrow(TypeError);
    }
  });

  it('syncFile: a store nothing persists has nothing to wait for', () => {
    const fs = make();
    if (fs instanceof OpfsFsSync) return; // OPFS drains: opfs-sync.test.ts
    fs.writeFileSync('/f', new Uint8Array([1]));
    expect(fs.syncFile('/f')).toBeUndefined();
    expect(fs.syncFile('/gone')).toBeUndefined();
  });
});

describe('LayeredFsSync writeFileRangeSync over a template file', () => {
  it('writes into the upper copy, the template bytes never change', () => {
    const fs = layered();
    const template = fs.readFileBytesSync('/t/a');
    fs.writeFileRangeSync('/t/a', new Uint8Array([255, 255]), 10);
    fs.writeFileRangeSync('/t/a', new Uint8Array([1]), null);
    const now = fs.readFileBytesSync('/t/a');
    expect([now.length, now[10], now[11], now[100]]).toEqual([101, 255, 255, 1]);
    expect(Array.from(template)).toEqual(Array.from(pattern(100)));
    expect(Array.from(layered().readFileBytesSync('/t/a'))).toEqual(Array.from(pattern(100)));
  });
});

// ADR-0596: a store never follows a link (`ELINK`); the link view reaches the target.
describe.each(backends.filter(([name]) => name !== 'OpfsFsSync'))(
  '%s range calls through a link',
  (_name, make) => {
    it('the store refuses a link as the final name; the view writes, reads and syncs its target', () => {
      const store = make();
      store.mkdirSync('/r', { recursive: true });
      store.writeFileSync('/r/f', new Uint8Array([1, 2, 3]));
      store.symlinkSync('f', '/r/l');
      const one = new Uint8Array([9]);
      expect(code(() => store.writeFileRangeSync('/r/l', one, 0))).toBe('ELINK');
      expect(code(() => store.readFileRangeSync('/r/l', 0, 1))).toBe('ELINK');
      const view = new LinkResolvingFsSync(store);
      expect(view.writeFileRangeSync('/r/l', one, 1)).toBe(2);
      expect(Array.from(view.readFileRangeSync('/r/l', 0, 3))).toEqual([1, 9, 3]);
      expect(Array.from(store.readFileBytesSync('/r/f'))).toEqual([1, 9, 3]);
      expect(view.syncFile('/r/l')).toBeUndefined();
    });
  },
);
