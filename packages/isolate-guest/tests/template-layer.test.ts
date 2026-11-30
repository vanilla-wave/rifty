/**
 * The layered state's reader (ADR-0572 §5): state bytes taken after guest code ran are the
 * guest's, so nothing a writer promises is assumed. Each refusal is the codec's named code, and
 * a refused state builds nothing.
 */
import { LayeredFsSync, MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import {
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
  const { rows } = readLayeredState(CLASSES, bytes, BIG);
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
const refused = (bytes: Uint8Array, options = BIG) => {
  try {
    decodeLayeredState(CLASSES, INDEX, bytes, options);
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'accepted';
};

describe('the layered state reader (ADR-0572 §5)', () => {
  it('round-trips a sandbox: rows for untouched template nodes, the rest explicit', () => {
    const fs = new LayeredFsSync(INDEX);
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const { rows } = readLayeredState(CLASSES, writeLayeredState(fs, BIG), BIG);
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

  it('counts rows in the cap: the same state over a cap one below its budget is TOO_LARGE', () => {
    const fs = new LayeredFsSync(INDEX);
    fs.writeFileSync('/workspace/w.js', enc.encode('w'));
    const budget = layeredStateBudget(fs);
    const bytes = writeLayeredState(fs, { maxBytes: budget });
    expect(refused(bytes, { maxBytes: budget })).toBe('accepted');
    expect(refused(bytes, { maxBytes: budget - 1 })).toBe('ERR_FS_SNAPSHOT_TOO_LARGE');
    expect(() => writeLayeredState(fs, { maxBytes: budget - 1 })).toThrow(
      expect.objectContaining({ code: 'ERR_FS_SNAPSHOT_TOO_LARGE' }),
    );
  });

  it('reads a wide hostile state in time linear in it: 20 000 rows under a directory of 20 000 files', () => {
    const fs = new LayeredFsSync(INDEX);
    for (let i = 0; i < 20_000; i++) fs.writeFileSync(`/workspace/f${i}`, new Uint8Array(0));
    const base = writeLayeredState(fs, BIG);
    const blob = new DataView(base.buffer).getUint32(12, true);
    const parts: number[] = [];
    const u32 = (n: number) => parts.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
    const str = (t: string) => {
      u32(t.length);
      for (let i = 0; i < t.length; i++) parts.push(t.charCodeAt(i) & 255, t.charCodeAt(i) >>> 8);
    };
    u32(20_000);
    for (let i = 0; i < 20_000; i++) {
      parts.push(1);
      str(`/workspace/r${i}`);
      str('/node_modules');
      const f = new DataView(new ArrayBuffer(32));
      for (let k = 0; k < 4; k++) f.setFloat64(8 * k, T0, true);
      for (const b of new Uint8Array(f.buffer)) parts.push(b);
    }
    const bytes = new Uint8Array(16 + blob + parts.length);
    bytes.set(base.subarray(0, 16 + blob));
    bytes.set(Uint8Array.from(parts), 16 + blob);
    const started = performance.now();
    expect(readLayeredState(CLASSES, bytes, BIG).rows).toHaveLength(20_000);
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
});
