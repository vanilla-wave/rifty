/**
 * The layered state's reader (ADR-0572 §5): state bytes taken after guest code ran are the
 * guest's, so nothing a writer promises is assumed. Each refusal is the codec's named code, and
 * a refused state builds nothing.
 */
import { LayeredFsSync, MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { snapshotBudget, snapshotFs } from '../src/snapshot.ts';
import {
  type DescribedNode,
  decodeLayeredState,
  layeredStateBudget,
  packTemplate,
  readLayeredState,
  templateIndex,
  writeLayeredState,
} from '../src/template-layer.ts';

const T0 = 1_600_000_000_000;
const TIMES = { mtimeMs: T0, atimeMs: T0, ctimeMs: T0, birthtimeMs: T0 };
const enc = new TextEncoder();
const PACK = packTemplate([
  { path: '/', dir: true, times: TIMES },
  { path: '/node_modules', dir: true, times: TIMES },
  { path: '/node_modules/a', dir: true, times: TIMES },
  { path: '/node_modules/a/index.js', dir: false, bytes: enc.encode('a'), times: TIMES },
  { path: '/workspace', dir: true, times: TIMES },
]);
const INDEX = templateIndex(PACK);
const BIG = { maxBytes: 1 << 30 };
const CLASSES = { LayeredFsSync, MemoryFsSync };

/** A state with the rows `edit` gives it: rewritten from a real one's rows over its blob. */
function withRows(
  edit: (rows: { kind: number; path: string; origin: string; times: number[] }[]) => void,
): Uint8Array {
  const fs = new LayeredFsSync(INDEX);
  fs.writeFileSync('/workspace/w.js', enc.encode('w'));
  const bytes = writeLayeredState(fs, BIG);
  const view = new DataView(bytes.buffer);
  const blob = view.getUint32(12, true);
  const { rows } = readLayeredState(CLASSES, INDEX, bytes, BIG);
  const plain = rows.map((r) => ({
    kind: r.kind === 'lazy' ? 1 : 2,
    path: r.path,
    origin: r.origin,
    times: [r.times.mtimeMs, r.times.atimeMs, r.times.ctimeMs, r.times.birthtimeMs],
  }));
  edit(plain);
  const parts: number[] = [];
  const u32 = (n: number) => parts.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
  const str = (s: string) => {
    u32(s.length);
    for (let i = 0; i < s.length; i++) parts.push(s.charCodeAt(i) & 255, s.charCodeAt(i) >>> 8);
  };
  u32(plain.length);
  for (const r of plain) {
    parts.push(r.kind);
    str(r.path);
    str(r.origin);
    for (const t of r.times) {
      const f = new DataView(new ArrayBuffer(8));
      f.setFloat64(0, t, true);
      parts.push(...new Uint8Array(f.buffer));
    }
  }
  const out = new Uint8Array(16 + blob + parts.length);
  out.set(bytes.subarray(0, 16 + blob));
  out.set(parts, 16 + blob);
  return out;
}
const refused = (bytes: Uint8Array, options = BIG, index = INDEX) => {
  try {
    decodeLayeredState(CLASSES, index, bytes, options);
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'accepted';
};

/** 20 000 directories and 1 000 files beside each other: a row of its own for each. */
const wide = (i: number) => `/node_modules/d${i}`;
const wideFile = (i: number) => `/node_modules/f${i}`;
const WIDE = templateIndex(
  packTemplate([
    { path: '/', dir: true, times: TIMES },
    { path: '/node_modules', dir: true, times: TIMES },
    ...Array.from({ length: 20_000 }, (_, i) => ({ path: wide(i), dir: true, times: TIMES })),
    ...Array.from({ length: 1_000 }, (_, i) => ({
      path: wideFile(i),
      dir: false,
      bytes: enc.encode('f'),
      times: TIMES,
    })),
  ]),
);
/** Raw rows: [kind 1 directory | 2 file, path, origin]. */
function rawRows(rows: Iterable<readonly [number, string, string]>): Uint8Array {
  const out: number[] = [];
  const u32 = (n: number) => out.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
  const f = new DataView(new ArrayBuffer(32));
  for (let k = 0; k < 4; k++) f.setFloat64(8 * k, T0, true);
  const times = new Uint8Array(f.buffer);
  for (const [kind, path, origin] of rows) {
    out.push(kind);
    for (const t of [path, origin]) {
      u32(t.length);
      for (let i = 0; i < t.length; i++) out.push(t.charCodeAt(i) & 255, t.charCodeAt(i) >>> 8);
    }
    for (const b of times) out.push(b);
  }
  return Uint8Array.from(out);
}
/** A state of this blob and these raw rows. */
function rawState(blob: Uint8Array, count: number, rows: Uint8Array): Uint8Array {
  const out = new Uint8Array(16 + blob.byteLength + 4 + rows.byteLength);
  const view = new DataView(out.buffer);
  out.set(writeLayeredState(new LayeredFsSync(INDEX), BIG).subarray(0, 12));
  view.setUint32(12, blob.byteLength, true);
  out.set(blob, 16);
  view.setUint32(16 + blob.byteLength, count, true);
  out.set(rows, 20 + blob.byteLength);
  return out;
}
const EMPTY_BLOB = snapshotFs(new MemoryFsSync(), { template: null, maxBytes: 1 << 20 });

describe('the reader decodes nothing it has not counted (a guest authors these bytes)', () => {
  const MAX = { maxBytes: 64 << 20 };
  const UNITS = 30 << 20;
  const row = (path: number, origin: number, body: number): Uint8Array => {
    const out = new Uint8Array(body);
    const view = new DataView(out.buffer);
    out[0] = 1;
    view.setUint32(1, path, true);
    if (5 + 2 * path + 4 <= body) view.setUint32(5 + 2 * path, origin, true);
    return out;
  };
  const blobOf = (path: number, size: number, body: number): Uint8Array => {
    const out = new Uint8Array(body);
    // Header 13 B, root record 41 B (v2: its mode); then a file: kind, path length, path, times, mode, size.
    out.set(EMPTY_BLOB.subarray(0, 13 + 41));
    const view = new DataView(out.buffer);
    out[54] = 2;
    view.setUint32(55, path, true);
    if (59 + 2 * path + 42 <= body) view.setFloat64(59 + 2 * path + 34, size, true);
    return out;
  };
  const fields: [string, () => Uint8Array][] = [
    ['a row path of 60 MiB', () => rawState(EMPTY_BLOB, 1, row(UNITS, 1, 5 + 2 * UNITS + 200))],
    ['an origin of 60 MiB', () => rawState(EMPTY_BLOB, 1, row(2, UNITS, 9 + 4 + 2 * UNITS + 40))],
    ['a row path past the end', () => rawState(EMPTY_BLOB, 1, row(0xffffffff, 1, 64))],
    ['an origin past the end', () => rawState(EMPTY_BLOB, 1, row(2, 0xffffffff, 64))],
    ['a row count past the end', () => rawState(EMPTY_BLOB, 0xffffffff, new Uint8Array(0))],
    [
      'a blob path of 60 MiB',
      () => rawState(blobOf(UNITS, 0, 2 * UNITS + 200), 0, new Uint8Array(0)),
    ],
    [
      'a blob file size past the end',
      () => rawState(blobOf(2, 2 ** 40, 200), 0, new Uint8Array(0)),
    ],
    [
      'a blob length past the end',
      () => {
        const s = rawState(EMPTY_BLOB, 0, new Uint8Array(0));
        new DataView(s.buffer).setUint32(12, 0xffffffff, true);
        return s;
      },
    ],
  ];
  for (const [name, make] of fields)
    it(`${name}: refused, under 8 192 code units of text made`, () => {
      const bytes = make();
      let made = 0;
      const real = String.fromCharCode;
      String.fromCharCode = (...units: number[]) => {
        made += units.length;
        return real(...units);
      };
      try {
        expect(refused(bytes, MAX)).toMatch(/^ERR_FS_SNAPSHOT_(CORRUPT|TOO_LARGE)$/);
      } finally {
        String.fromCharCode = real;
      }
      expect(made).toBeLessThan(8192);
    });

  it('rows stop at the cap, counted as what they stand for', () => {
    const rows = rawRows(Array.from({ length: 20_000 }, (_, i) => [1, `/r${i}`, wide(i)] as const));
    const started = performance.now();
    const state = rawState(EMPTY_BLOB, 20_000, rows);
    expect(refused(state, { maxBytes: 8 << 20 }, WIDE)).toBe('ERR_FS_SNAPSHOT_TOO_LARGE');
    expect(refused(state, BIG, WIDE)).toBe('accepted');
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('rows in their hundreds of thousands stop at the second of one template entry', () => {
    const one = rawRows([[1, '/x', '/node_modules']]);
    const rows = new Uint8Array(one.byteLength * 400_000);
    for (let i = 0; i < 400_000; i++) rows.set(one, i * one.byteLength);
    const started = performance.now();
    expect(refused(rawState(EMPTY_BLOB, 400_000, rows), { maxBytes: 64 << 20 })).toBe(
      'ERR_FS_SNAPSHOT_CORRUPT',
    );
    expect(performance.now() - started).toBeLessThan(300);
  });

  it('paths longer than V8 hashes by content, 800 of them alike, cost what they weigh', () => {
    // A string over 16 383 units hashes by its length alone: kept as Map or Set keys, each would be compared with all before it.
    const long = `/workspace/${'d'.repeat(16_000)}`;
    const fs = new LayeredFsSync(WIDE);
    fs.mkdirSync('/workspace', { recursive: true });
    fs.mkdirSync(long, {});
    const base = writeLayeredState(fs, BIG);
    const blob = base.subarray(16, 16 + new DataView(base.buffer).getUint32(12, true));
    const bytes = rawState(
      blob,
      800,
      rawRows(
        Array.from(
          { length: 800 },
          (_, i) =>
            [2, `${long}/${'e'.repeat(1000)}${String(i).padStart(4, '0')}`, wideFile(i)] as const,
        ),
      ),
    );
    const started = performance.now();
    expect(refused(bytes, { maxBytes: 1 << 28 }, WIDE)).toBe('accepted');
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('the layered state reader (ADR-0572 §5)', () => {
  it('round-trips a sandbox: rows for untouched template nodes, the rest explicit', () => {
    const fs = new LayeredFsSync(INDEX);
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const { rows } = readLayeredState(CLASSES, INDEX, writeLayeredState(fs, BIG), BIG);
    expect(rows.map((r) => [r.kind, r.path, r.origin])).toEqual([
      ['lazy', '/node_modules', '/node_modules'],
    ]);
    const back = decodeLayeredState(CLASSES, INDEX, writeLayeredState(fs, BIG), BIG);
    expect(new TextDecoder().decode(back.readFileBytesSync('/node_modules/a/index.js'))).toBe('a');
    expect(writeLayeredState(back, BIG)).toEqual(writeLayeredState(fs, BIG));
  });

  it('accepts the rows as written (the editor below changes nothing by itself)', () => {
    expect(refused(withRows(() => {}))).toBe('accepted');
  });

  type Row = { kind: number; path: string; origin: string; times: number[] };
  /** The one row of the state above (`/node_modules`) with `fields` in place of its own. */
  const first =
    (fields: (r: Row) => Partial<Row>) =>
    (rows: Row[]): void => {
      Object.assign(rows[0] as Row, fields(rows[0] as Row));
    };
  const cases: [string, (rows: Row[]) => void][] = [
    ['a non-canonical path', first(() => ({ path: '/node_modules/../x' }))],
    ['a row twice', (rows) => rows.push({ ...(rows[0] as Row) })],
    ['a row at a path the blob holds', first(() => ({ path: '/workspace' }))],
    ['a row outside an explicit directory', first(() => ({ path: '/nope/x' }))],
    [
      'a row under another row',
      (rows) => rows.push({ ...(rows[0] as Row), path: '/node_modules/q' }),
    ],
    ['a lazy row naming no template entry', first(() => ({ origin: '/node_modules/zz' }))],
    ['a lazy row naming a template file', first(() => ({ origin: '/node_modules/a/index.js' }))],
    ['a ref row naming a template directory', first(() => ({ kind: 2 }))],
    [
      'a row with other times than its entry',
      first((r) => ({ times: [T0 + 1, ...r.times.slice(1)] })),
    ],
    ['a time outside the Date range', first((r) => ({ times: [T0, 9e15, ...r.times.slice(2)] }))],
    ['an unknown row kind', first(() => ({ kind: 3 }))],
  ];
  for (const [name, edit] of cases)
    it(`refuses ${name}: ERR_FS_SNAPSHOT_CORRUPT`, () => {
      expect(refused(withRows(edit))).toBe('ERR_FS_SNAPSHOT_CORRUPT');
    });

  it('refuses bytes after the rows, and a truncated row', () => {
    const ok = withRows(() => {});
    expect(refused(Uint8Array.from([...ok, 0]))).toBe('ERR_FS_SNAPSHOT_CORRUPT');
    expect(refused(ok.subarray(0, ok.byteLength - 3))).toBe('ERR_FS_SNAPSHOT_CORRUPT');
  });

  it('counts a row as what it stands for: one below the budget of the same tree without a template is TOO_LARGE', () => {
    const fs = new LayeredFsSync(INDEX);
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const plain = new MemoryFsSync();
    for (const d of ['/node_modules', '/node_modules/a', '/workspace']) plain.mkdirSync(d, {});
    plain.writeFileSync('/node_modules/a/index.js', enc.encode('a'));
    plain.writeFileSync('/workspace/w.js', enc.encode('w'));
    const budget = layeredStateBudget(fs, INDEX);
    expect(budget).toBe(snapshotBudget(plain));
    const bytes = writeLayeredState(fs, BIG);
    expect(refused(bytes, { maxBytes: budget })).toBe('accepted');
    expect(refused(bytes, { maxBytes: budget - 1 })).toBe('ERR_FS_SNAPSHOT_TOO_LARGE');
    // The writer's own bound: the wire's bytes and a charge per node and row, within the count + slack.
    expect(writeLayeredState(fs, { maxBytes: budget + INDEX.slack }).byteLength).toBeGreaterThan(0);
    expect(() => writeLayeredState(fs, { maxBytes: bytes.byteLength })).toThrow(
      expect.objectContaining({ code: 'ERR_FS_SNAPSHOT_TOO_LARGE' }),
    );
  });

  it('reads a wide hostile state in time linear in it: 20 000 rows under a directory of 20 000 files', () => {
    const fs = new LayeredFsSync(WIDE);
    fs.mkdirSync('/workspace', {});
    for (let i = 0; i < 20_000; i++) fs.writeFileSync(`/workspace/f${i}`, new Uint8Array(0));
    const base = writeLayeredState(fs, BIG);
    const blob = base.subarray(16, 16 + new DataView(base.buffer).getUint32(12, true));
    const rows = Array.from(
      { length: 20_000 },
      (_, i) => [1, `/workspace/r${i}`, wide(i)] as const,
    );
    const bytes = rawState(blob, 20_000, rawRows(rows));
    const started = performance.now();
    expect(readLayeredState(CLASSES, WIDE, bytes, BIG).rows).toHaveLength(20_000);
    expect(refused(bytes, BIG, WIDE)).toBe('accepted');
    // Linear: tens of ms; a stat of the parent per row (20 000 children counted each) takes seconds.
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('removes and renames a directory of 200 000 entries (no argument-count limit)', () => {
    const fs = new LayeredFsSync(INDEX);
    fs.mkdirSync('/workspace/wide/sub', { recursive: true });
    for (let i = 0; i < 200_000; i++)
      fs.writeFileSync(`/workspace/wide/sub/f${i}`, new Uint8Array(0));
    fs.renameSync('/workspace/wide', '/workspace/moved');
    fs.rmSync('/workspace/moved', { recursive: true });
    expect(fs.existsSync('/workspace/moved')).toBe(false);
  });

  it('renames and removes a tree of 1 000 levels at the cost of one call, and 12 000 levels with no stack', () => {
    const fs = new LayeredFsSync(INDEX);
    const deep = (n: number, root: string) => {
      let p = root;
      for (let i = 0; i < n; i++) {
        fs.mkdirSync(p, {});
        p += '/d';
      }
    };
    deep(1_000, '/workspace/deep');
    const started = performance.now();
    fs.renameSync('/workspace/deep', '/workspace/moved');
    fs.rmSync('/workspace/moved', { recursive: true });
    expect(performance.now() - started).toBeLessThan(20);
    // Made top down by moving: each level's path stays short.
    fs.mkdirSync('/workspace/t', {});
    for (let i = 0; i < 12_000; i++) {
      fs.mkdirSync('/workspace/n', {});
      fs.renameSync('/workspace/t', '/workspace/n/t');
      fs.renameSync('/workspace/n', '/workspace/t');
    }
    fs.renameSync('/workspace/t', '/workspace/u');
    expect(() => writeLayeredState(fs, { maxBytes: 64 << 20 })).toThrow(
      expect.objectContaining({ code: 'ERR_FS_SNAPSHOT_TOO_LARGE' }),
    );
    fs.rmSync('/workspace/u', { recursive: true });
  });

  it('holds a template file by reference: one copy of its bytes, the index’s', () => {
    const fs = new LayeredFsSync(INDEX);
    const p = '/node_modules/a/index.js';
    expect(fs.readFileBytesSync(p)).toBe(INDEX.get(p)?.bytes);
    const back = decodeLayeredState(CLASSES, INDEX, writeLayeredState(fs, BIG), BIG);
    expect(back.readFileBytesSync(p)).toBe(INDEX.get(p)?.bytes);
    back.renameSync('/node_modules/a', '/workspace/a');
    expect(back.readFileBytesSync('/workspace/a/index.js')).toBe(INDEX.get(p)?.bytes);
  });

  it('what the reader accepts the writer writes: an origin has one row, a second is refused', () => {
    const fs = new LayeredFsSync(INDEX);
    const p = '/node_modules/a/index.js';
    for (let i = 0; i < 300; i++) {
      fs.writeFileSync(`/workspace/c${i}`, fs.readFileBytesSync(p));
      fs.restoreStatSync(`/workspace/c${i}`, TIMES);
    }
    const cap = layeredStateBudget(fs, INDEX);
    const bytes = writeLayeredState(fs, { maxBytes: cap + INDEX.slack });
    const back = decodeLayeredState(CLASSES, INDEX, bytes, { maxBytes: cap });
    expect(layeredStateBudget(back, INDEX)).toBe(cap);
    expect(writeLayeredState(back, { maxBytes: cap + INDEX.slack }).byteLength).toBe(
      bytes.byteLength,
    );
    const { rows } = readLayeredState(CLASSES, INDEX, bytes, BIG);
    expect(new Set(rows.map((r) => r.origin)).size).toBe(rows.length);
    expect(
      refused(
        withRows((r) => {
          r.push({ ...(r[0] as (typeof r)[number]), path: '/workspace/again' });
        }),
      ),
    ).toBe('ERR_FS_SNAPSHOT_CORRUPT');
  });

  it('the writer refuses what the reader would: a name, a time; and an allocation the memory refuses', () => {
    const write = (edit: (fs: LayeredFsSync) => void) => {
      const fs = new LayeredFsSync(INDEX);
      edit(fs);
      try {
        writeLayeredState(fs, { maxBytes: 1 << 24 });
      } catch (e) {
        return (e as { code?: string }).code;
      }
      return 'written';
    };
    const long = 'n'.repeat(16_384);
    const bad = 'ERR_FS_SNAPSHOT_UNREPRESENTABLE';
    expect(write((fs) => fs.mkdirSync(`/${long.slice(1)}`, {}))).toBe('written');
    expect(write((fs) => fs.mkdirSync(`/${long}`, {}))).toBe(bad);
    // An untouched template directory under a name too long: a row.
    expect(write((fs) => fs.renameSync('/node_modules/a', `/${long}`))).toBe(bad);
    expect(write((fs) => fs.utimes('/workspace', 9e15, 0))).toBe(bad);
    const huge = { byteLength: 2 ** 45 } as unknown as Uint8Array;
    const fake = {
      describe(visit: (n: DescribedNode, depth: number) => void) {
        visit({ kind: 'dir', path: '/', times: TIMES, mode: 0o755 }, 0);
        visit({ kind: 'file', path: '/x', times: TIMES, mode: 0o644, bytes: huge }, 1);
      },
    };
    expect(() => writeLayeredState(fake, { maxBytes: Number.MAX_SAFE_INTEGER })).toThrow(
      expect.objectContaining({ code: 'ERR_FS_SNAPSHOT_TOO_LARGE' }),
    );
  });

  it('a template of 12 000 levels: a failed call at its bottom, the count, a run boundary, no stack', () => {
    const entries = [{ path: '/', dir: true, times: TIMES }];
    let p = '';
    for (let i = 0; i < 12_000; i++) {
      p += '/d';
      entries.push({ path: p, dir: true, times: TIMES });
    }
    const index = templateIndex(packTemplate(entries));
    const fs = new LayeredFsSync(index);
    const fresh = layeredStateBudget(fs, index);
    expect(() => fs.rmSync(`${p}/none`, {})).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(layeredStateBudget(fs, index)).toBe(fresh);
    fs.forgetReads();
    expect(layeredStateBudget(fs, index)).toBe(fresh);
    expect(() => writeLayeredState(fs, { maxBytes: 64 << 20 }).byteLength).not.toThrow();
  }, 60_000);

  it('lets go, at a run boundary, of what was only read: a template directory is read from the index again', () => {
    let asked = 0;
    const fs = new LayeredFsSync({
      get: INDEX.get,
      children: (p) => {
        asked++;
        return INDEX.children(p);
      },
    });
    fs.readdirSync('/node_modules/a');
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const state = writeLayeredState(fs, BIG);
    fs.forgetReads();
    expect(writeLayeredState(fs, BIG)).toEqual(state);
    asked = 0;
    expect(fs.readdirSync('/node_modules/a').map((d) => d.name)).toEqual(['index.js']);
    // /node_modules and /node_modules/a were let go; `/` and /workspace hold a change.
    expect(asked).toBe(2);
  });
});

describe('modes and links in the pack and the state (ADR-0596)', () => {
  const LINKED = templateIndex(
    packTemplate([
      { path: '/', dir: true, times: TIMES },
      { path: '/node_modules', dir: true, times: TIMES },
      { path: '/node_modules/.bin', dir: true, times: TIMES, mode: 0o700 },
      { path: '/node_modules/.bin/x', dir: false, link: '../x/cli.js', times: TIMES },
      { path: '/node_modules/x', dir: true, times: TIMES },
      {
        path: '/node_modules/x/cli.js',
        dir: false,
        bytes: enc.encode('cli'),
        times: TIMES,
        mode: 0o755,
      },
      { path: '/workspace', dir: true, times: TIMES },
    ]),
  );
  /** The tree as a store lists it, links not followed. */
  const listing = (fs: LayeredFsSync | MemoryFsSync) => {
    const out: unknown[] = [];
    const walk = (p: string): void => {
      const s = fs.lstatSync(p);
      out.push([p, s.mode, s.isSymbolicLink ? fs.readlinkSync(p) : null]);
      if (s.isDirectory)
        for (const d of fs.readdirSync(p)) walk(p === '/' ? `/${d.name}` : `${p}/${d.name}`);
    };
    walk('/');
    return out;
  };

  it('the pack carries each mode and each link', () => {
    expect(LINKED.get('/node_modules/.bin/x')).toMatchObject({
      dir: false,
      link: '../x/cli.js',
      mode: 0o777,
    });
    expect(LINKED.get('/node_modules/x/cli.js')?.mode).toBe(0o755);
    expect(LINKED.get('/node_modules/.bin')?.mode).toBe(0o700);
    // A create's mode where the entry names none.
    expect(LINKED.get('/workspace')?.mode).toBe(0o755);
    const fs = new LayeredFsSync(LINKED);
    expect(fs.lstatSync('/node_modules/.bin/x').isSymbolicLink).toBe(true);
    expect(fs.readlinkSync('/node_modules/.bin/x')).toBe('../x/cli.js');
  });

  it('a state round-trips links and modes, untouched template ones by row, the rest explicit', () => {
    const fs = new LayeredFsSync(LINKED);
    fs.symlinkSync('/node_modules/.bin/x', '/workspace/run');
    fs.symlinkSync('nowhere', '/workspace/dangling');
    fs.writeFileSync('/workspace/w.sh', enc.encode('w'), 0o750);
    fs.mkdirSync('/workspace/private', { mode: 0o700 });
    const bytes = writeLayeredState(fs, BIG);
    const { rows } = readLayeredState(CLASSES, LINKED, bytes, BIG);
    expect(rows.map((r) => [r.kind, r.path])).toEqual([['lazy', '/node_modules']]);
    const back = decodeLayeredState(CLASSES, LINKED, bytes, BIG);
    expect(listing(back)).toEqual(listing(fs));
    expect(writeLayeredState(back, BIG)).toEqual(bytes);
    // A chmod of a template file makes it explicit, its mode kept.
    back.chmodSync('/node_modules/x/cli.js', 0o700);
    const again = decodeLayeredState(CLASSES, LINKED, writeLayeredState(back, BIG), BIG);
    expect(again.statSync('/node_modules/x/cli.js').mode).toBe(0o700);
    expect(listing(again)).toEqual(listing(back));
  });

  it('counts a link as the plain tree does: the budget of the same tree without a template', () => {
    const fs = new LayeredFsSync(LINKED);
    fs.symlinkSync('t'.repeat(500), '/workspace/l');
    const plain = new MemoryFsSync();
    for (const d of ['/node_modules', '/node_modules/.bin', '/node_modules/x', '/workspace'])
      plain.mkdirSync(d, {});
    plain.symlinkSync('../x/cli.js', '/node_modules/.bin/x');
    plain.writeFileSync('/node_modules/x/cli.js', enc.encode('cli'));
    plain.symlinkSync('t'.repeat(500), '/workspace/l');
    expect(layeredStateBudget(fs, LINKED)).toBe(snapshotBudget(plain));
  });

  it('refuses a row naming a template link, and a state of another version', () => {
    const fs = new LayeredFsSync(LINKED);
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const bytes = writeLayeredState(fs, BIG);
    const blob = new DataView(bytes.buffer).getUint32(12, true);
    const linkRow = rawState(
      bytes.subarray(16, 16 + blob),
      1,
      rawRows([[2, '/workspace/x', '/node_modules/.bin/x']]),
    );
    expect(refused(linkRow, BIG, LINKED)).toBe('ERR_FS_SNAPSHOT_CORRUPT');
    const v1 = bytes.slice();
    new DataView(v1.buffer).setUint32(8, 1, true);
    expect(refused(v1, BIG, LINKED)).toBe('ERR_FS_SNAPSHOT_VERSION');
  });
});
