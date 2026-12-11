/**
 * Format v2 (v1 + modes and links, ADR-0596), its reader of v1 and v2 over hostile bytes
 * (ADR-0567 §1–§7, goal `isolate-host-fs-snapshot` I1–I5), in the consumer's Node realm over
 * rifty `MemoryFs`. `encode` below is an independent writer of the ADR's byte layout (CRC from
 * `node:zlib`): it pins the format and forges blobs a correct writer never makes.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { crc32 } from 'node:zlib';
import { createMemoryFs, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it, vi } from 'vitest';
import {
  FsSnapshotError,
  type SnapshotOptions,
  type SnapshotTemplate,
  restoreFs,
  snapshotBudget,
  snapshotFs,
} from '../src/index.ts';
import { listFs } from './snapshot-support.ts';

const carrier = it;

interface Rec {
  kind: number;
  path: string;
  times?: readonly [number, number, number, number];
  bytes?: Uint8Array;
  size?: number;
  /** v2, a directory's or file's: default 0o755 / 0o644. */
  mode?: number;
  /** v2, a link's (kind 3). */
  target?: string;
  /** A link's target length, when not its own. */
  targetUnits?: number;
}

const OPTIONS: SnapshotOptions = { template: null, maxBytes: 1 << 24 };
/** Budget an entry takes from `maxBytes` beyond its bytes (ADR-0567 §7). */
const ENTRY_COST = 384;
/** Budget per code unit of an entry's path (ADR-0567 §7). */
const PATH_COST = 8;
/** Budget per level of an entry's depth (ADR-0567 §7). */
const DEPTH_COST = 80;
const depthOf = (path: string): number => (path === '/' ? 0 : path.split('/').length - 1);
/** The budget a tree's snapshot needs: its bytes + per entry, per path unit, per level. */
const budgetOf = (fs: ReturnType<typeof createMemoryFs>['fsSync'], blob: Uint8Array): number =>
  listFs(fs).reduce(
    (n, row) =>
      n +
      ENTRY_COST +
      PATH_COST * (row.path.length + (row.target?.length ?? 0)) +
      DEPTH_COST * depthOf(row.path),
    blob.length,
  );
const MiB = 1 << 20;
/** The golden blob's tree (listFs form), fixed when the fixture was written. */
const GOLDEN_TREE = JSON.parse(
  readFileSync(new URL('./fixtures/snapshot-v1.json', import.meta.url), 'utf8'),
) as unknown;
const MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x46, 0x53, 0x00];

/**
 * ADR-0567 §1, written by hand; v2: a directory's or file's u16 mode after its times, a link
 * (kind 3) a u32 target length and its units there. `tail` lands between `end` and the CRC.
 */
function encode(
  recs: readonly Rec[],
  {
    template = null,
    version = 2,
    tail = [],
    crc,
  }: {
    template?: SnapshotTemplate | null;
    version?: number;
    tail?: readonly number[];
    crc?: number;
  } = {},
): Uint8Array {
  const out: number[] = [...MAGIC];
  const u8 = (v: number) => out.push(v & 0xff);
  const u16 = (v: number) => out.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    out.push(...b);
  };
  const f64 = (v: number) => {
    const b = Buffer.alloc(8);
    b.writeDoubleLE(v);
    out.push(...b);
  };
  const units = (s: string) => {
    for (let i = 0; i < s.length; i++) u16(s.charCodeAt(i));
  };
  u32(version);
  if (template === null) u8(0);
  else {
    u8(1);
    u16(template.id.length);
    units(template.id);
    u16(template.version.length);
    units(template.version);
  }
  for (const r of recs) {
    u8(r.kind);
    u32(r.path.length);
    units(r.path);
    for (const t of r.times ?? [10, 20, 30, 40]) f64(t);
    if (version >= 2 && r.kind === 3) {
      const target = r.target ?? '';
      u32(r.targetUnits ?? target.length);
      units(target);
      continue;
    }
    if (version >= 2) u16(r.mode ?? (r.kind === 1 ? 0o755 : 0o644));
    if (r.kind === 2) {
      const bytes = r.bytes ?? new Uint8Array(0);
      f64(r.size ?? bytes.length);
      out.push(...bytes);
    }
  }
  u8(0);
  out.push(...tail);
  const body = Buffer.from(out);
  const sum = Buffer.alloc(4);
  sum.writeUInt32LE(crc ?? crc32(body));
  return new Uint8Array(Buffer.concat([body, sum]));
}

const root: Rec = { kind: 1, path: '/' };
const dir = (path: string): Rec => ({ kind: 1, path });
const file = (path: string, text = ''): Rec => ({
  kind: 2,
  path,
  bytes: new Uint8Array(Buffer.from(text)),
});
const link = (path: string, target: string): Rec => ({ kind: 3, path, target });
type Fs = ReturnType<typeof createMemoryFs>['fsSync'];
/** `path` as the writer records it (`lstat`: a link is not followed). */
function recOf(fs: Fs, path: string): Rec {
  const s = fs.lstatSync(path);
  const times = [s.mtime, s.atime, s.metadata?.ctime, s.metadata?.birthtime] as [
    number,
    number,
    number,
    number,
  ];
  if (s.isSymbolicLink) return { kind: 3, path, times, target: fs.readlinkSync(path) };
  return s.isDirectory
    ? { kind: 1, path, times, mode: s.mode as number }
    : { kind: 2, path, times, mode: s.mode as number, bytes: fs.readFileBytesSync(path) };
}

/** A target with content of its own, to prove a refusal leaves it untouched. */
function target() {
  const fs = createMemoryFs().fsSync;
  fs.mkdirSync('/workspace/keep', { recursive: true });
  fs.writeFileSync('/workspace/keep/a.txt', new Uint8Array([7, 8]));
  return fs;
}

/** `bytes` is refused with `code`, the message carries no blob text, the target is unchanged. */
function refused(bytes: Uint8Array, code: string, options: SnapshotOptions = OPTIONS): void {
  const fs = target();
  const before = listFs(fs);
  let caught: unknown;
  try {
    restoreFs(fs, bytes, options);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(FsSnapshotError);
  const error = caught as FsSnapshotError;
  expect(error.code).toBe(code);
  expect(error.message).toMatch(new RegExp(`^${code}: [ -~]+$`));
  expect(error.message).not.toContain('SECRET');
  expect(listFs(fs)).toEqual(before);
}

describe('format v2 layout (ADR-0567 §1, §2; ADR-0596)', () => {
  carrier(
    'a tree writes exactly the ADR bytes: root first, pre-order, code-unit order, full stat, modes, links',
    () => {
      const fs = createMemoryFs().fsSync;
      fs.mkdirSync('/b', { recursive: false, mode: 0o700 });
      fs.writeFileSync('/a', new Uint8Array([1, 2, 3]));
      fs.writeFileSync('/b/\uD800', new Uint8Array(0));
      fs.chmodSync('/a', 0o4755);
      fs.chmodSync('/', 0o711);
      fs.symlinkSync('b/\uD800', '/c');
      fs.symlinkSync('/b', '/b/up');
      const template = { id: 'tpl', version: 'v1' };
      const paths = ['/', '/a', '/b', '/b/up', '/b/\uD800', '/c'];
      const expected = encode(
        paths.map((p) => recOf(fs, p)),
        { template },
      );
      expect(Buffer.from(snapshotFs(fs, { template, maxBytes: 1 << 20 })).toString('hex')).toBe(
        Buffer.from(expected).toString('hex'),
      );
    },
  );

  carrier(
    'the same tree gives the same bytes, whatever the creation order; snapshot changes nothing (I5)',
    () => {
      const build = (order: readonly string[]) => {
        const fs = createMemoryFs().fsSync;
        for (const name of order) fs.writeFileSync(`/${name}`, new Uint8Array(Buffer.from(name)));
        for (const name of order)
          fs.restoreStatSync(`/${name}`, {
            mtimeMs: 1,
            atimeMs: 2,
            ctimeMs: 3,
            birthtimeMs: 4,
          });
        fs.restoreStatSync('/', { mtimeMs: 1, atimeMs: 2, ctimeMs: 3, birthtimeMs: 4 });
        return fs;
      };
      const one = build(['b', 'a', 'é', 'B']);
      const two = build(['é', 'B', 'a', 'b']);
      const before = listFs(one);
      const first = snapshotFs(one, OPTIONS);
      expect(listFs(one)).toEqual(before);
      // Only content and stat decide: `ino` is not in the format, times are set alike.
      expect(Buffer.from(snapshotFs(one, OPTIONS)).equals(Buffer.from(first))).toBe(true);
      expect(Buffer.from(snapshotFs(two, OPTIONS)).equals(Buffer.from(first))).toBe(true);
    },
  );

  carrier(
    'restore replaces the whole target with exactly the snapshot tree, stat included (I1)',
    () => {
      const source = createMemoryFs().fsSync;
      source.mkdirSync('/workspace/empty', { recursive: true });
      source.writeFileSync(
        '/workspace/bin',
        new Uint8Array(Array.from({ length: 256 }, (_, i) => i)),
      );
      source.utimes('/workspace/bin', 1.5, 2.25);
      const fs = target();
      restoreFs(fs, snapshotFs(source, OPTIONS), OPTIONS);
      expect(listFs(fs)).toEqual(listFs(source));
    },
  );

  carrier('a restore changes nothing outside its target (I3)', () => {
    const other = createMemoryFs().fsSync;
    other.writeFileSync('/mine', new Uint8Array([9]));
    const before = listFs(other);
    const blob = encode([root, dir('/w'), file('/w/a', 'x'), file('/w/b', 'y')]);
    other.writeFileSync('/probe1', new Uint8Array(0));
    const first = other.statSync('/probe1').metadata?.ino as number;
    restoreFs(target(), blob, OPTIONS);
    other.writeFileSync('/probe2', new Uint8Array(0));
    // The format carries no `ino`, so no blob value can reach the realm's counter by construction;
    // it moves only by the nodes created: target() 4 (its root too), restore 3, probe2 1.
    expect(other.statSync('/probe2').metadata?.ino).toBe(first + 8);
    other.rmSync('/probe1', {});
    other.rmSync('/probe2', {});
    expect(listFs(other).map(({ path, bytes }) => ({ path, bytes }))).toEqual(
      before.map(({ path, bytes }) => ({ path, bytes })),
    );
  });

  carrier('100 000 siblings round-trip: no quadratic pass over a directory (I3)', () => {
    const wide = createMemoryFs().fsSync;
    for (let i = 0; i < 100_000; i++) wide.writeFileSync(`/f${i}`, new Uint8Array(0));
    const options = { template: null, maxBytes: 1 << 30 };
    const bytes = snapshotFs(wide, options);
    const back = createMemoryFs().fsSync;
    restoreFs(back, bytes, options);
    expect(Buffer.from(snapshotFs(back, options)).equals(Buffer.from(bytes))).toBe(true);
  });
});

describe('long names (ADR-0567 §5, I3)', () => {
  carrier('restore: a blob name of 16 383 code units is accepted, 16 384 refused', () => {
    restoreFs(createMemoryFs().fsSync, encode([root, file(`/${'n'.repeat(16_383)}`)]), OPTIONS);
    refused(encode([root, file(`/${'n'.repeat(16_384)}`)]), 'ERR_FS_SNAPSHOT_CORRUPT');
  });

  carrier('a name of 16 383 code units round-trips; a longer one is refused at snapshot', () => {
    const fs = createMemoryFs().fsSync;
    fs.writeFileSync(`/${'n'.repeat(16_383)}`, new Uint8Array([1]));
    const back = createMemoryFs().fsSync;
    restoreFs(back, snapshotFs(fs, OPTIONS), OPTIONS);
    expect(listFs(back)).toEqual(listFs(fs));
    fs.writeFileSync(`/${'m'.repeat(16_384)}`, new Uint8Array([1]));
    expect(() => snapshotFs(fs, OPTIONS)).toThrow(/^ERR_FS_SNAPSHOT_UNREPRESENTABLE: /);
  });

  carrier('no Map or Set is keyed by a string V8 would hash by length (no hash flooding)', () => {
    // V8 hashes strings over 16 383 units by length alone: such keys make a Map
    // quadratic. 200 files under a 16 380-unit directory: every path is longer.
    const deep = `/${'d'.repeat(16_380)}`;
    const bytes = encode([
      root,
      dir(deep),
      ...Array.from({ length: 200 }, (_, i) => file(`${deep}/f${String(i).padStart(4, '0')}`)),
    ]);
    let longest = 0;
    const watch = (key: unknown) => {
      if (typeof key === 'string') longest = Math.max(longest, key.length);
    };
    const setNative = Map.prototype.set;
    const getNative = Map.prototype.get;
    const hasNative = Map.prototype.has;
    const addNative = Set.prototype.add;
    const setHasNative = Set.prototype.has;
    Map.prototype.set = function (key, value) {
      watch(key);
      return setNative.call(this, key, value);
    };
    Map.prototype.get = function (key) {
      watch(key);
      return getNative.call(this, key);
    };
    Map.prototype.has = function (key) {
      watch(key);
      return hasNative.call(this, key);
    };
    Set.prototype.add = function (key) {
      watch(key);
      return addNative.call(this, key);
    };
    Set.prototype.has = function (key) {
      watch(key);
      return setHasNative.call(this, key);
    };
    try {
      restoreFs(createMemoryFs().fsSync, bytes, { template: null, maxBytes: 1 << 30 });
    } finally {
      Map.prototype.set = setNative;
      Map.prototype.get = getNative;
      Map.prototype.has = hasNative;
      Set.prototype.add = addNative;
      Set.prototype.has = setHasNative;
    }
    expect(longest).toBeGreaterThan(0);
    expect(longest).toBeLessThanOrEqual(16_383);
  });
});

describe('the writer never emits what the reader refuses (ADR-0567 §5, I3)', () => {
  // States rifty's FS holds that the format cannot carry (Node never produces them:
  // NaN/huge times and NUL: aligned with Node by the sandbox goal, PR #419).
  const odd: readonly [string, (fs: ReturnType<typeof createMemoryFs>['fsSync']) => void][] = [
    ['NaN time', (fs) => fs.utimes('/a', Number.NaN, 1)],
    ['infinite time', (fs) => fs.utimes('/a', 1, Number.POSITIVE_INFINITY)],
    ['time 1e306', (fs) => fs.utimes('/a', 1e306, 1)],
    ['time past the Date range', (fs) => fs.utimes('/a', 1, 8.64e15 + 1)],
    ['NUL in a name', (fs) => fs.writeFileSync('/a\0b', new Uint8Array(0))],
    [
      'a name over 16 383 code units',
      (fs) => fs.writeFileSync(`/${'n'.repeat(16_384)}`, new Uint8Array(0)),
    ],
    // A store keeps any target text; Linux holds none empty or with NUL (`symlink(2)`).
    ['an empty link target', (fs) => fs.symlinkSync('', '/l')],
    ['NUL in a link target', (fs) => fs.symlinkSync('a\0b', '/l')],
    ['the Date range edge', (fs) => fs.utimes('/a', -8.64e15, 8.64e15)],
    [
      'negative zero and sub-ms times',
      (fs) =>
        fs.restoreStatSync('/a', { mtimeMs: -0, atimeMs: 1.25, ctimeMs: 0.5, birthtimeMs: -1.5 }),
    ],
    [
      'every permission bit, and none',
      (fs) => {
        fs.chmodSync('/a', 0o7777);
        fs.chmodSync('/', 0);
      },
    ],
  ];
  for (const [label, alter] of odd) {
    carrier(`${label}: snapshot refuses by name, or its blob restores`, () => {
      const fs = createMemoryFs().fsSync;
      fs.writeFileSync('/a', new Uint8Array([1]));
      alter(fs);
      let bytes: Uint8Array | undefined;
      try {
        bytes = snapshotFs(fs, OPTIONS);
      } catch (error) {
        expect(error).toBeInstanceOf(FsSnapshotError);
        expect((error as FsSnapshotError).code).toBe('ERR_FS_SNAPSHOT_UNREPRESENTABLE');
        return;
      }
      const back = createMemoryFs().fsSync;
      restoreFs(back, bytes, OPTIONS);
      expect(listFs(back)).toEqual(listFs(fs));
    });
  }

  carrier('the states the format cannot carry are refused, the edge ones restore', () => {
    const outcome = (alter: (fs: ReturnType<typeof createMemoryFs>['fsSync']) => void) => {
      const fs = createMemoryFs().fsSync;
      fs.writeFileSync('/a', new Uint8Array([1]));
      alter(fs);
      try {
        snapshotFs(fs, OPTIONS);
        return 'ok';
      } catch (error) {
        return (error as FsSnapshotError).code;
      }
    };
    expect(odd.map(([label, alter]) => [label, outcome(alter)])).toEqual([
      ['NaN time', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['infinite time', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['time 1e306', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['time past the Date range', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['NUL in a name', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['a name over 16 383 code units', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['an empty link target', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['NUL in a link target', 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'],
      ['the Date range edge', 'ok'],
      ['negative zero and sub-ms times', 'ok'],
      ['every permission bit, and none', 'ok'],
    ]);
  });

  it("a directory's child names are judged before its own charge: unrepresentable before too large", () => {
    for (const name of ['a\0b', 'n'.repeat(16_384)]) {
      const fs = createMemoryFs().fsSync;
      fs.writeFileSync(`/${name}`, new Uint8Array(0));
      expect(() => snapshotFs(fs, { template: null, maxBytes: 1 })).toThrow(
        /^ERR_FS_SNAPSHOT_UNREPRESENTABLE: /,
      );
    }
  });
});

describe('restore input (ADR-0567 §6)', () => {
  carrier('file bytes are owned copies, also from a Buffer blob', () => {
    const fs = createMemoryFs().fsSync;
    fs.writeFileSync('/a', new Uint8Array([1, 2, 3]));
    const blob = Buffer.from(snapshotFs(fs, OPTIONS));
    const back = createMemoryFs().fsSync;
    restoreFs(back, blob, OPTIONS);
    blob.fill(0);
    const data = back.readFileBytesSync('/a');
    expect([...data]).toEqual([1, 2, 3]);
    expect(data.buffer.byteLength).toBe(3);
  });

  carrier('a Uint8Array from another realm is accepted; a non-Uint8Array is a TypeError', () => {
    const fs = createMemoryFs().fsSync;
    fs.writeFileSync('/a', new Uint8Array([4]));
    const bytes = snapshotFs(fs, OPTIONS);
    const foreign = runInNewContext(
      '(b) => new Uint8Array(b)',
      {},
    )(Array.from(bytes)) as Uint8Array;
    const back = createMemoryFs().fsSync;
    restoreFs(back, foreign, OPTIONS);
    expect([...back.readFileBytesSync('/a')]).toEqual([4]);
    for (const wrong of [new Uint16Array(4), new DataView(new ArrayBuffer(4)), [1, 2], 'x'])
      expect(() => restoreFs(createMemoryFs().fsSync, wrong as never, OPTIONS)).toThrow(TypeError);
  });

  carrier(
    'dense blobs: each entry counts ENTRY_COST against maxBytes, checked before writing',
    () => {
      // 50 000 empty dirs: ~2.5 MB of bytes, ~19 MB of budget.
      const fs = createMemoryFs().fsSync;
      for (let i = 0; i < 50_000; i++) fs.mkdirSync(`/${i.toString(36)}`, { recursive: false });
      const blob = snapshotFs(fs, { template: null, maxBytes: 1 << 30 });
      const budget = budgetOf(fs, blob);
      expect(() => snapshotFs(fs, { template: null, maxBytes: budget - 1 })).toThrow(
        /^ERR_FS_SNAPSHOT_TOO_LARGE: /,
      );
      refused(blob, 'ERR_FS_SNAPSHOT_TOO_LARGE', { template: null, maxBytes: budget - 1 });
      restoreFs(createMemoryFs().fsSync, blob, { template: null, maxBytes: budget });
    },
  );
});

interface GoldenRow {
  path: string;
  kind: 'dir' | 'file' | 'link';
  mode?: number;
  bytes?: string;
  target?: string;
  mtimeMs: number;
  atimeMs: number;
  ctimeMs: number;
  birthtimeMs: number;
}
/** A recorded listing rebuilt as a tree, not from its blob. */
function fromListing(rows: readonly GoldenRow[]): Fs {
  const fs = createMemoryFs().fsSync;
  for (const row of rows) {
    if (row.kind === 'link') fs.symlinkSync(row.target ?? '', row.path);
    else if (row.kind === 'file')
      fs.writeFileSync(row.path, new Uint8Array(Buffer.from(row.bytes ?? '', 'base64')));
    else if (row.path !== '/') fs.mkdirSync(row.path, { recursive: false });
    if (row.mode !== undefined && row.kind !== 'link') fs.chmodSync(row.path, row.mode);
  }
  for (const { path, mtimeMs, atimeMs, ctimeMs, birthtimeMs } of rows)
    fs.restoreStatSync(path, { mtimeMs, atimeMs, ctimeMs, birthtimeMs });
  return fs;
}

describe('golden v1 blob (ADR-0567 §3: every later reader reads it)', () => {
  // Written by the v1 writer on 2026-11-22. Never regenerate: a reader that fails here broke v1.
  const golden = new Uint8Array(
    readFileSync(new URL('./fixtures/snapshot-v1.bin', import.meta.url)),
  );
  const template = { id: 'golden', version: '1' };
  /** v1 kept no modes: what rifty created then (ADR-0596). */
  const withDefaults = (GOLDEN_TREE as GoldenRow[]).map((row) => ({
    ...row,
    mode: row.kind === 'dir' ? 0o755 : 0o644,
  }));

  carrier('restores to its recorded tree, modes 0o755 / 0o644', () => {
    const fs = createMemoryFs().fsSync;
    // A mode the target had before is not kept: the root's too.
    fs.chmodSync('/', 0o700);
    restoreFs(fs, golden, { template, maxBytes: 1 << 20 });
    expect(listFs(fs)).toEqual(withDefaults);
  });

  carrier('its tree written again is v2: the same records, each with its mode', () => {
    const fs = fromListing(GOLDEN_TREE as GoldenRow[]);
    const expected = encode(
      listFs(fs).map((r) => recOf(fs, r.path)),
      { template },
    );
    const bytes = snapshotFs(fs, { template, maxBytes: 1 << 20 });
    expect(new DataView(bytes.buffer).getUint32(8, true)).toBe(2);
    expect(Buffer.from(bytes).equals(Buffer.from(expected))).toBe(true);
  });

  carrier('a v1 record of kind 3 is refused: v1 has no links', () => {
    refused(encode([root, { kind: 3, path: '/link' }], { version: 1 }), 'ERR_FS_SNAPSHOT_CORRUPT');
  });
});

describe('golden v2 blob (ADR-0567 §3, ADR-0596: every later reader reads it)', () => {
  // Written by the v2 writer on 2026-12-09. Never regenerate: a reader that fails here broke v2.
  const golden = new Uint8Array(
    readFileSync(new URL('./fixtures/snapshot-v2.bin', import.meta.url)),
  );
  const tree = JSON.parse(
    readFileSync(new URL('./fixtures/snapshot-v2.json', import.meta.url), 'utf8'),
  ) as GoldenRow[];
  const template = { id: 'golden', version: '2' };

  carrier('restores to its recorded tree: links as links, every mode', () => {
    const fs = createMemoryFs().fsSync;
    restoreFs(fs, golden, { template, maxBytes: 1 << 20 });
    expect(listFs(fs)).toEqual(tree);
    expect(tree.filter((r) => r.kind === 'link').length).toBeGreaterThan(2);
  });

  carrier('the v2 writer writes exactly these bytes for its tree', () => {
    const bytes = snapshotFs(fromListing(tree), { template, maxBytes: 1 << 20 });
    expect(Buffer.from(bytes).equals(Buffer.from(golden))).toBe(true);
  });
});

describe('modes and links (ADR-0596)', () => {
  /** Links of each kind and modes beyond a create's, the root's too. */
  function linked(): Fs {
    const fs = createMemoryFs().fsSync;
    fs.mkdirSync('/w/node_modules/x', { recursive: true });
    fs.mkdirSync('/w/node_modules/.bin', { recursive: true });
    fs.writeFileSync(
      '/w/node_modules/x/cli.js',
      new Uint8Array(Buffer.from('#!/usr/bin/env node')),
    );
    fs.chmodSync('/w/node_modules/x/cli.js', 0o755);
    fs.symlinkSync('../x/cli.js', '/w/node_modules/.bin/x');
    fs.symlinkSync('/w/node_modules/x', '/w/abs');
    fs.symlinkSync('nowhere', '/w/dangling');
    // A loop: a walk that followed it would never end.
    fs.symlinkSync('.', '/w/self');
    fs.writeFileSync('/w/secret', new Uint8Array(0));
    fs.chmodSync('/w/secret', 0);
    fs.mkdirSync('/w/private', { mode: 0o700 });
    fs.chmodSync('/', 0o711);
    return fs;
  }

  carrier(
    'round-trip: each link restored as a link to its target, each mode kept, same bytes',
    () => {
      const fs = linked();
      const bytes = snapshotFs(fs, OPTIONS);
      const back = target();
      restoreFs(back, bytes, OPTIONS);
      expect(listFs(back)).toEqual(listFs(fs));
      expect(back.lstatSync('/w/node_modules/.bin/x').isSymbolicLink).toBe(true);
      expect(back.readlinkSync('/w/node_modules/.bin/x')).toBe('../x/cli.js');
      // Followed in the namespace, as `node_modules/.bin/x` is run.
      expect(
        Buffer.from(linkView(back).readFileBytesSync('/w/node_modules/.bin/x')).toString(),
      ).toBe('#!/usr/bin/env node');
      expect(back.statSync('/w/node_modules/x/cli.js').mode).toBe(0o755);
      expect(back.statSync('/').mode).toBe(0o711);
      expect(Buffer.from(snapshotFs(back, OPTIONS)).equals(Buffer.from(bytes))).toBe(true);
    },
  );

  carrier('snapshot never follows a link: a link to a directory is one record', () => {
    const fs = linked();
    const entries = listFs(fs).length;
    const bytes = snapshotFs(fs, OPTIONS);
    const back = createMemoryFs().fsSync;
    restoreFs(back, bytes, OPTIONS);
    expect(listFs(back)).toHaveLength(entries);
    expect(back.readdirSync('/w').find((d) => d.name === 'abs')).toMatchObject({
      isSymbolicLink: true,
    });
  });

  carrier("a link's target counts against the budget as a path's units", () => {
    const fs = createMemoryFs().fsSync;
    fs.symlinkSync('t'.repeat(1000), '/l');
    const blob = snapshotFs(fs, OPTIONS);
    const budget = budgetOf(fs, blob);
    expect(snapshotBudget(fs)).toBe(budget);
    expect(() => snapshotFs(fs, { template: null, maxBytes: budget - 1 })).toThrow(
      /^ERR_FS_SNAPSHOT_TOO_LARGE: /,
    );
    refused(blob, 'ERR_FS_SNAPSHOT_TOO_LARGE', { template: null, maxBytes: budget - 1 });
    restoreFs(createMemoryFs().fsSync, blob, { template: null, maxBytes: budget });
  });

  carrier('a v1 blob restores with the modes rifty created then: 0o755 / 0o644', () => {
    const fs = target();
    fs.chmodSync('/', 0o700);
    restoreFs(fs, encode([root, dir('/d'), file('/d/f', 'x')], { version: 1 }), OPTIONS);
    expect(listFs(fs).map((r) => [r.path, r.mode])).toEqual([
      ['/', 0o755],
      ['/d', 0o755],
      ['/d/f', 0o644],
    ]);
  });
});

describe('a restore failing while writing, in the consumer realm (ADR-0567 §6)', () => {
  carrier('is ERR_FS_SNAPSHOT_INCOMPLETE, whatever the FS threw', () => {
    const source = createMemoryFs().fsSync;
    for (const name of ['a', 'b', 'c']) source.writeFileSync(`/${name}`, new Uint8Array([1]));
    const blob = snapshotFs(source, OPTIONS);
    // A consumer FS that fails on its second write (a full disk, a quota).
    const real = createMemoryFs().fsSync;
    let writes = 0;
    const failing = Object.assign(Object.create(real) as typeof real, {
      writeFileSync(path: string, data: Uint8Array) {
        if (++writes === 2) throw new Error('ENOSPC');
        real.writeFileSync(path, data);
      },
    });
    expect(() => restoreFs(failing, blob, OPTIONS)).toThrow(/^ERR_FS_SNAPSHOT_INCOMPLETE: /);
  });
});

describe('a record the budget refuses allocates nothing (ADR-0567 §5, §7)', () => {
  carrier('its path is charged before it is decoded or split', () => {
    // Four nested 16 000-unit names: paths the bytes admit but the path charge does not.
    const seg = 'x'.repeat(16_000);
    const paths = [1, 2, 3, 4].map((n) => `/${Array.from({ length: n }, () => seg).join('/')}`);
    const bytes = encode([root, ...paths.slice(0, 3).map(dir), file(paths[3] as string)]);
    const units = paths.reduce((n, p) => n + p.length, 1);
    const decodes = (maxBytes: number) => {
      const spy = vi.spyOn(String, 'fromCharCode');
      try {
        restoreFs(createMemoryFs().fsSync, bytes, { template: null, maxBytes });
        return { ok: true, calls: spy.mock.calls.length };
      } catch (error) {
        expect((error as FsSnapshotError).code).toBe('ERR_FS_SNAPSHOT_TOO_LARGE');
        return { ok: false, calls: spy.mock.calls.length };
      } finally {
        spy.mockRestore();
      }
    };
    const enough = bytes.length + 5 * ENTRY_COST + PATH_COST * units + DEPTH_COST * 10;
    const accepted = decodes(enough);
    const refusedNow = decodes(bytes.length + 2 * ENTRY_COST + PATH_COST * 1000);
    // Accepted: the paths are decoded (one call per 4096 units); refused at the first: only `/` was.
    expect(accepted).toEqual({ ok: true, calls: expect.any(Number) });
    expect(accepted.calls).toBeGreaterThan(20);
    expect(refusedNow).toEqual({ ok: false, calls: 1 });
  });
});

describe('the budget bounds time as well as memory (ADR-0567 §7, I3)', () => {
  const budget = 16 * MiB;
  const options = { template: null, maxBytes: budget };
  const best = (blob: Uint8Array) => {
    const started = performance.now();
    restoreFs(createMemoryFs().fsSync, blob, options);
    return performance.now() - started;
  };
  /** The largest tree `grow(k)` builds that snapshots within the budget (k found by bisection). */
  const largest = (
    grow: (k: number) => ReturnType<typeof createMemoryFs>['fsSync'],
    max: number,
  ) => {
    let lo = 1;
    let hi = max;
    let blob = snapshotFs(grow(1), options);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      try {
        const bytes = snapshotFs(grow(mid), options);
        lo = mid;
        blob = bytes;
      } catch (error) {
        if ((error as FsSnapshotError).code !== 'ERR_FS_SNAPSHOT_TOO_LARGE') throw error;
        hi = mid;
      }
    }
    return blob;
  };
  const flat = (k: number) => {
    const fs = createMemoryFs().fsSync;
    for (let i = 0; i < k; i++) fs.mkdirSync(`/${i.toString(36)}`, { recursive: false });
    return fs;
  };
  const chain = (depth: number, leaves = 0) => {
    const fs = createMemoryFs().fsSync;
    let path = '';
    for (let i = 0; i < depth; i++) {
      path += '/a';
      fs.mkdirSync(path, { recursive: false });
    }
    for (let i = 0; i < leaves; i++)
      fs.mkdirSync(`${path}/${i.toString(36)}`, { recursive: false });
    return fs;
  };

  /** Files with 16 383-unit names under a dir with one too: the longest paths a budget admits. */
  const longNames = (k: number) => {
    const fs = createMemoryFs().fsSync;
    const deep = `/${'d'.repeat(16_383)}`;
    fs.mkdirSync(deep, { recursive: false });
    for (let i = 0; i < k; i++)
      fs.writeFileSync(
        `${deep}/${String(i).padStart(5, '0')}${'n'.repeat(16_378)}`,
        new Uint8Array(0),
      );
    return fs;
  };

  carrier(
    'a deep chain, leaves at depth and long names cost the same order of time as flat entries',
    () => {
      // Relative to the flat densest blob of the same budget, interleaved rounds,
      // best of 5 per shape: load or a GC pause hits a sample, not the minimum.
      // Typical ratios 0.6–1.3 (M3 Pro); the uncharged reader gave 14.5 for the chain.
      const blobs = [
        largest(flat, 200_000),
        largest(chain, 3_000),
        largest((k) => chain(100, k), 200_000),
        largest(longNames, 300),
      ];
      const best5 = blobs.map(() => Number.POSITIVE_INFINITY);
      for (let r = 0; r < 5; r++)
        blobs.forEach((blob, k) => {
          best5[k] = Math.min(best5[k] as number, best(blob));
        });
      const [flatMs, chainMs, leavesMs, longMs] = best5 as [number, number, number, number];
      expect(chainMs / flatMs).toBeLessThan(4);
      expect(leavesMs / flatMs).toBeLessThan(4);
      expect(longMs / flatMs).toBeLessThan(4);
    },
  );
});

describe('random trees: snapshot refuses by name or restores byte for byte (ADR-0567 §5)', () => {
  // A fixed-seed generator (mulberry32) over what rifty's FS holds. Most trees
  // are representable and non-trivial (tens of entries, depth, files, dirs and
  // links, odd names, modes); one in five gets one state the format cannot carry, and the
  // refusal must name exactly that.
  const rng = (start: number) => {
    let seed = start;
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const PARTS = [
    'a',
    'B',
    'é',
    '😀',
    '\uD800',
    '\uDFFF',
    ' ',
    'x\ny',
    '.git',
    '__proto__',
    'constructor',
    'z'.repeat(300),
  ];
  const TIMES = [0, -0, 1.25, -1e12, 8.64e15, -8.64e15, 1_700_000_000_000.5];
  const BAD: readonly [
    string,
    (fs: ReturnType<typeof createMemoryFs>['fsSync'], dir: string) => void,
  ][] = [
    [
      'NUL in a name',
      (fs, dir) => fs.writeFileSync(`${dir === '/' ? '' : dir}/bad\0name`, new Uint8Array(0)),
    ],
    [
      'a name over 16 383 code units',
      (fs, dir) =>
        fs.writeFileSync(`${dir === '/' ? '' : dir}/${'m'.repeat(16_384)}`, new Uint8Array(0)),
    ],
    ['a time outside the Date range', (fs, dir) => fs.utimes(dir, 1, 8.64e15 + 1)],
    ['a NaN time', (fs, dir) => fs.utimes(dir, Number.NaN, 1)],
  ];
  carrier('200 trees', () => {
    const next = rng(20261122);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
    const counts = {
      restored: 0,
      refused: 0,
      entries: 0,
      deepest: 0,
      files: 0,
      dirs: 0,
      links: 0,
    };
    for (let t = 0; t < 200; t++) {
      const fs = createMemoryFs().fsSync;
      const dirs = ['/'];
      for (let i = 0, n = 20 + Math.floor(next() * 40); i < n; i++) {
        const parent = pick(dirs);
        const name = `${pick(PARTS)}${pick(PARTS)}${i}`;
        const path = parent === '/' ? `/${name}` : `${parent}/${name}`;
        if (next() < 0.35) {
          fs.mkdirSync(path, { recursive: false });
          dirs.push(path);
          counts.dirs++;
        } else if (next() < 0.15) {
          fs.symlinkSync(next() < 0.5 ? pick(PARTS) : `${parent}/${pick(PARTS)}/..`, path);
          counts.links++;
        } else {
          const bytes = Array.from({ length: Math.floor(next() * 64) }, () =>
            Math.floor(next() * 256),
          );
          fs.writeFileSync(path, new Uint8Array(bytes));
          counts.files++;
        }
        if (next() < 0.3 && !fs.lstatSync(path).isSymbolicLink)
          fs.chmodSync(path, Math.floor(next() * 0o10000));
        if (next() < 0.5)
          fs.restoreStatSync(path, {
            mtimeMs: pick(TIMES),
            atimeMs: pick(TIMES),
            ctimeMs: pick(TIMES),
            birthtimeMs: pick(TIMES),
          });
        counts.deepest = Math.max(counts.deepest, path.split('/').length - 1);
      }
      counts.entries += listFs(fs).length;
      const bad = next() < 0.2 ? pick(BAD) : undefined;
      if (bad) bad[1](fs, pick(dirs));
      let blob: Uint8Array;
      try {
        blob = snapshotFs(fs, { template: null, maxBytes: 1 << 26 });
      } catch (error) {
        // Refused only when the tree holds the state, and by its name.
        expect(bad?.[0], `tree ${t}: ${String(error)}`).toBeDefined();
        expect((error as FsSnapshotError).code).toBe('ERR_FS_SNAPSHOT_UNREPRESENTABLE');
        expect((error as Error).message).toMatch(bad?.[0].includes('name') ? /name/ : /time/);
        counts.refused++;
        continue;
      }
      expect(bad, `tree ${t} holds ${bad?.[0]} yet snapshotted`).toBeUndefined();
      const back = createMemoryFs().fsSync;
      restoreFs(back, blob, { template: null, maxBytes: 1 << 26 });
      expect(listFs(back)).toEqual(listFs(fs));
      expect(
        Buffer.from(snapshotFs(back, { template: null, maxBytes: 1 << 26 })).equals(
          Buffer.from(blob),
        ),
      ).toBe(true);
      counts.restored++;
    }
    expect(counts.restored).toBeGreaterThan(140);
    expect(counts.refused).toBeGreaterThan(20);
    expect(counts.entries / 200).toBeGreaterThan(20);
    expect(counts.deepest).toBeGreaterThan(4);
    expect(counts.dirs).toBeGreaterThan(1000);
    expect(counts.files).toBeGreaterThan(1000);
    expect(counts.links).toBeGreaterThan(200);
  });
});

describe('limits (ADR-0567 §7, I4)', () => {
  carrier(
    'snapshot: a blob of exactly maxBytes passes, one byte less is refused before allocating',
    () => {
      const fs = createMemoryFs().fsSync;
      fs.writeFileSync('/big', new Uint8Array(10_000));
      // The budget is the blob's bytes + per entry, per path unit, per level (ADR-0567 §7).
      const size = snapshotFs(fs, OPTIONS).length;
      const budget = size + 2 * ENTRY_COST + PATH_COST * ('/'.length + '/big'.length) + DEPTH_COST;
      expect(snapshotFs(fs, { template: null, maxBytes: budget }).length).toBe(size);
      expect(() => snapshotFs(fs, { template: null, maxBytes: budget - 1 })).toThrow(
        /^ERR_FS_SNAPSHOT_TOO_LARGE: /,
      );
      const blob = snapshotFs(fs, OPTIONS);
      restoreFs(createMemoryFs().fsSync, blob, { template: null, maxBytes: budget });
      refused(blob, 'ERR_FS_SNAPSHOT_TOO_LARGE', { template: null, maxBytes: budget - 1 });
    },
  );

  carrier('snapshotBudget is the least maxBytes the snapshot fits', () => {
    const fs = createMemoryFs().fsSync;
    fs.mkdirSync('/a/b', { recursive: true });
    fs.writeFileSync('/a/b/big', new Uint8Array(10_000));
    fs.writeFileSync('/a/x', new Uint8Array(3));
    const budget = snapshotBudget(fs);
    expect(budget).toBe(budgetOf(fs, snapshotFs(fs, OPTIONS)));
    expect(snapshotFs(fs, { template: null, maxBytes: budget }).length).toBeGreaterThan(0);
    expect(() => snapshotFs(fs, { template: null, maxBytes: budget - 1 })).toThrow(
      /^ERR_FS_SNAPSHOT_TOO_LARGE: /,
    );
  });

  carrier('restore: length over maxBytes is refused first, even for garbage', () => {
    refused(new Uint8Array(100).fill(0x41), 'ERR_FS_SNAPSHOT_TOO_LARGE', {
      template: null,
      maxBytes: 99,
    });
  });

  carrier('a claimed file size past the bytes present is refused, not allocated', () => {
    const bytes = encode([root, { kind: 2, path: '/f', size: 2 ** 50 }]);
    refused(bytes, 'ERR_FS_SNAPSHOT_CORRUPT');
  });

  carrier('invalid options are TypeErrors', () => {
    const fs = createMemoryFs().fsSync;
    for (const options of [
      { template: null, maxBytes: 0 },
      { template: null, maxBytes: 1.5 },
      { template: null, maxBytes: Number.NaN },
      { template: { id: 1, version: 'v' } },
      { template: { id: '', version: 'v' }, maxBytes: 10 },
      { template: { id: 'x'.repeat(65_536), version: 'v' }, maxBytes: 10 },
      { maxBytes: 10 },
    ] as unknown as SnapshotOptions[]) {
      expect(() => snapshotFs(fs, options)).toThrow(TypeError);
      expect(() => restoreFs(fs, new Uint8Array(0), options)).toThrow(TypeError);
    }
  });
});

describe('hostile bytes (ADR-0567 §5, I2, I3)', () => {
  const valid = () => encode([root, dir('/w'), file('/w/a', 'SECRET-a')]);

  carrier('every truncation is refused', () => {
    const bytes = valid();
    for (let n = 0; n < bytes.length; n++) refused(bytes.subarray(0, n), 'ERR_FS_SNAPSHOT_CORRUPT');
  });

  carrier('every flipped bit is refused; in the version field as a version', () => {
    const bytes = valid();
    for (let i = 0; i < bytes.length; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const copy = bytes.slice();
        copy[i] = (copy[i] as number) ^ (1 << bit);
        // Version 2 with its bit 1 flipped is version 0: never released, not a snapshot.
        const version = i >= 8 && i < 12 && !(i === 8 && bit === 1);
        refused(copy, version ? 'ERR_FS_SNAPSHOT_VERSION' : 'ERR_FS_SNAPSHOT_CORRUPT');
      }
    }
  });

  carrier('a wrong checksum, a foreign magic and an empty blob are corrupt', () => {
    refused(encode([root], { crc: 0 }), 'ERR_FS_SNAPSHOT_CORRUPT');
    const foreign = valid();
    foreign[0] = 0x50;
    refused(foreign, 'ERR_FS_SNAPSHOT_CORRUPT');
    refused(new Uint8Array(0), 'ERR_FS_SNAPSHOT_CORRUPT');
  });

  carrier('a later format version names both numbers', () => {
    const fs = target();
    expect(() => restoreFs(fs, encode([root], { version: 3 }), OPTIONS)).toThrow(
      /^ERR_FS_SNAPSHOT_VERSION: .*\b3\b.*\b2\b/,
    );
    refused(encode([root], { version: 3 }), 'ERR_FS_SNAPSHOT_VERSION');
    // No version 0 was ever released: not a snapshot.
    refused(encode([root], { version: 0 }), 'ERR_FS_SNAPSHOT_CORRUPT');
  });

  carrier('another template, none, or one where none was expected', () => {
    const t = { id: 'tpl', version: '1' };
    // The blob's own template is guest text: never echoed.
    const guestT = encode([root], { template: { id: 'SECRET-id', version: 'SECRET-v' } });
    refused(guestT, 'ERR_FS_SNAPSHOT_TEMPLATE');
    refused(guestT, 'ERR_FS_SNAPSHOT_TEMPLATE', { template: t, maxBytes: 1 << 20 });
    const withT = encode([root], { template: t });
    refused(withT, 'ERR_FS_SNAPSHOT_TEMPLATE');
    refused(withT, 'ERR_FS_SNAPSHOT_TEMPLATE', {
      template: { id: 'tpl', version: '2' },
      maxBytes: 1 << 20,
    });
    refused(withT, 'ERR_FS_SNAPSHOT_TEMPLATE', {
      template: { id: 'other', version: '1' },
      maxBytes: 1 << 20,
    });
    refused(encode([root]), 'ERR_FS_SNAPSHOT_TEMPLATE', { template: t, maxBytes: 1 << 20 });
    const fs = createMemoryFs().fsSync;
    restoreFs(fs, withT, { template: t, maxBytes: 1 << 20 });
  });

  // [label, records, bytes after `end`, the refusal's detail when another check would also refuse]
  const structural: readonly (readonly [
    string,
    readonly Rec[],
    (readonly number[] | undefined)?,
    RegExp?,
  ])[] = [
    ['no root entry', [dir('/w')]],
    ['root as a file', [file('/')]],
    ['root twice', [root, dir('/')]],
    ['duplicate path', [root, file('/SECRET'), file('/SECRET')]],
    ['dir and file at one path', [root, dir('/x'), file('/x')]],
    ['relative path', [root, file('SECRET')]],
    ['.. segment', [root, dir('/w'), file('/w/../SECRET')]],
    ['. segment', [root, dir('/w'), file('/w/./SECRET')]],
    ['empty segment', [root, dir('/w'), file('/w//SECRET')]],
    ['trailing slash', [root, dir('/w/')]],
    ['NUL in a name', [root, file('/SECRET\0x')]],
    ['parent missing', [root, file('/nope/SECRET')], undefined, /outside its parent directory/],
    ['parent is a file', [root, file('/f'), file('/f/SECRET')]],
    ['child before its parent', [root, file('/w/SECRET'), dir('/w')]],
    ['siblings out of code-unit order', [root, file('/b'), file('/a')]],
    ['back into a closed directory', [root, dir('/a'), dir('/b'), file('/a/x')]],
    ['a name over 16 383 code units', [root, file(`/${'n'.repeat(16_384)}`)]],
    ['unknown kind', [root, { kind: 4, path: '/x' }]],
    ['a mode over 0o7777', [root, { ...file('/a'), mode: 0o10000 }], undefined, /bad mode/],
    ['the root a link', [link('/', '/')]],
    ['an entry under a link', [root, link('/l', '.'), file('/l/SECRET')]],
    ['an empty link target', [root, link('/l', '')], undefined, /link target/],
    ['NUL in a link target', [root, link('/l', 'SECRET\0x')], undefined, /link target/],
    ['a link target past the end', [root, { ...link('/l', 'x'), targetUnits: 0x7fffffff }]],
    ['NaN time', [root, { ...file('/a'), times: [Number.NaN, 0, 0, 0] }]],
    ['infinite time', [root, { ...file('/a'), times: [0, 0, Number.POSITIVE_INFINITY, 0] }]],
    ['size not an integer', [root, { ...file('/a', 'xy'), size: 1.5 }], undefined, /bad file size/],
    [
      'time past the Date range',
      [root, { ...file('/a'), times: [8.64e15 + 1, 0, 0, 0] }],
      undefined,
      /time/,
    ],
    ['negative size', [root, { ...file('/a'), size: -1 }], undefined, /bad file size/],
    [
      'size −0 (restores as +0: not byte-exact)',
      [root, { ...file('/a'), size: -0 }],
      undefined,
      /bad file size/,
    ],
    ['bytes after end', [root], [0x53, 0x45, 0x43]],
  ];
  for (const [label, recs, tail, detail] of structural) {
    carrier(`${label} — refused, nothing written`, () => {
      refused(encode(recs, { tail }), 'ERR_FS_SNAPSHOT_CORRUPT');
      if (detail)
        expect(() => restoreFs(target(), encode(recs, { tail }), OPTIONS)).toThrow(detail);
    });
  }

  carrier('a path or template length past the end is refused', () => {
    const bytes = encode([root, file('/a')]);
    // Header 13 B, root record 1 + 4 + 2 + 32 + 2 (mode) = 41 B: the second path length is at 55.
    const view = new DataView(bytes.buffer);
    expect(bytes[54]).toBe(2);
    view.setUint32(55, 0x7fffffff, true);
    const body = bytes.subarray(0, bytes.length - 4);
    view.setUint32(bytes.length - 4, crc32(body), true);
    refused(bytes, 'ERR_FS_SNAPSHOT_CORRUPT');
    const t = { id: 'tpl', version: '1' };
    const withT = encode([root], { template: t });
    const tv = new DataView(withT.buffer);
    tv.setUint16(13, 0xffff, true);
    tv.setUint32(withT.length - 4, crc32(withT.subarray(0, withT.length - 4)), true);
    refused(withT, 'ERR_FS_SNAPSHOT_CORRUPT', { template: t, maxBytes: 1 << 20 });
  });
});
