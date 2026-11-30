/**
 * The template layer's acceptance (ADR-0572 §2, probe G of
 * `docs/backlog/distribution/reference/isolate-host-sandbox-template-probes/`): seeded sequences
 * of `mkdir`, write, a host write, `rm`, `rename`, `cpSync`, `copyFileSync`, `utimes`, read,
 * `readdir` and `stat` over a small template run on rifty's FS WITHOUT a template holding the same
 * files (`MemoryFsSync`, the oracle) and on a layered construction. Equal in every sequence:
 * every call's whole returned value (`stat` but `ino`), the tree, the tree carried over the wire
 * and rebuilt over a fresh template view, the same with a rebuild at a seeded point (a run
 * boundary), the cap's count against an independent count of the wire, every untouched row
 * against the template entry it names; and the sequence's reads alone (and a read of every
 * template file) leave the wire a fresh sandbox's. The shared template bytes never change.
 *
 * Constructions: the product's `LayeredFsSync` over the product's wire (must pass every
 * sequence) and the two the design rejected (`fixtures/rejected-layers/`: an existence-derived
 * difference, and every held node on the wire) — the oracle's teeth: each must fail it.
 */
import { createHash } from 'node:crypto';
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
import * as V1 from './fixtures/rejected-layers/layered-v1.ts';
import * as V2 from './fixtures/rejected-layers/layered-v2.ts';

// ---- the template: six files under /node_modules, every time T0 ----------------------------
const T0 = 1_600_000_000_000;
const TIMES0 = { mtimeMs: T0, atimeMs: T0, ctimeMs: T0, birthtimeMs: T0 };
const TPL: Record<string, string> = {
  '/node_modules/a/package.json': '{"main":"index.js"}',
  '/node_modules/a/index.js': "module.exports = 'a';",
  '/node_modules/a/lib/x.js': 'x',
  '/node_modules/a/lib/y.js': 'y',
  '/node_modules/b/index.js': 'b',
  '/node_modules/b/sub/s.js': 's',
};
const enc = new TextEncoder();
const dec = new TextDecoder();
const FILES = Object.entries(TPL).map(([p, t]) => [p, enc.encode(t)] as const);
const DIRS = new Set(['/']);
for (const [p] of FILES) {
  const parts = p.split('/').filter(Boolean);
  for (let i = 1; i < parts.length; i++) DIRS.add(`/${parts.slice(0, i).join('/')}`);
}
const SUBDIRS = [...DIRS].filter((d) => d !== '/').sort();
const OPTS = { maxBytes: 1 << 30 };
const CLASSES = { LayeredFsSync, MemoryFsSync };

/** The product's template: one pack (index + bytes), its index built once and shared. */
const PACK = packTemplate([
  { path: '/', dir: true, times: TIMES0 },
  ...SUBDIRS.map((path) => ({ path, dir: true, times: TIMES0 })),
  ...FILES.map(([path, bytes]) => ({ path, dir: false, bytes, times: TIMES0 })),
]);
const INDEX = templateIndex(PACK);
const packHash = (): string => createHash('sha256').update(PACK).digest('hex');

/** The rejected designs' own template form (probe rows: kind, path, offset, size, times). */
const PROBE_PACK = new Uint8Array(FILES.reduce((n, [, d]) => n + d.length, 0));
const PROBE_ROWS: [number, string, number, number, number, number, number, number][] = SUBDIRS.map(
  (d) => [1, d, 0, 0, T0, T0, T0, T0],
);
{
  let off = 0;
  for (const [p, d] of FILES) {
    PROBE_PACK.set(d, off);
    PROBE_ROWS.push([2, p, off, d.length, T0, T0, T0, T0]);
    off += d.length;
  }
}

// ---- the generator (probe G's, seeds and grammar unchanged) --------------------------------
type Op = readonly [string, string, unknown?];
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const POOL = [
  ...SUBDIRS,
  ...Object.keys(TPL),
  '/node_modules/c',
  '/node_modules/c/z.js',
  '/node_modules/a/new',
  '/node_modules/a/new/n.js',
  '/node_modules/b/sub/t.js',
  '/workspace/w',
  '/workspace/w/f.js',
  // Same names as template entries, so copies and renames merge into template directories.
  '/workspace/w/lib',
  '/workspace/w/lib/x.js',
  '/node_modules/b/lib',
  '/node_modules/b/lib/x.js',
  '/workspace/g.js',
];
const TIMES = [1_610_000_000_000, 1_620_000_000_000];
const BODIES = ['one', "module.exports = 'a';", ''];
const KINDS = [
  'mkdir',
  'write',
  'write',
  'hostwrite',
  'hostwrite',
  'cpconflict',
  'rm',
  'rm',
  'rename',
  'rename',
  'cp',
  'copy',
  'utimes',
  'read',
  'readdir',
  'stat',
];
function sequence(seed: number): Op[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const ops: Op[] = [];
  const len = 4 + Math.floor(r() * 10);
  for (let i = 0; i < len; i++) {
    const k = pick(KINDS);
    const p = pick(POOL);
    if (k === 'mkdir') ops.push([k, p, { recursive: r() < 0.5 }]);
    else if (k === 'write' || k === 'hostwrite') ops.push([k, p, pick(BODIES)]);
    else if (k === 'cpconflict') {
      // A source tree merged into a template directory, often with an entry whose kind clashes
      // with the destination's, so the copy fails midway after writing its first entries.
      const dst = pick(['/node_modules/a', '/node_modules/b', '/node_modules/a/lib']);
      const v = r();
      ops.push(['hostwrite', '/workspace/cc/f.js', 'f']);
      if (v < 0.5) {
        ops.push(['hostwrite', '/workspace/cc/index.js', pick(BODIES)]);
        ops.push(['write', pick(['/workspace/cc/lib', '/workspace/cc/sub']), 'x']);
      } else if (v < 0.75)
        ops.push([
          'hostwrite',
          pick(['/workspace/cc/index.js/k.js', '/workspace/cc/x.js/k.js']),
          'k',
        ]);
      else ops.push(['hostwrite', pick(['/workspace/cc/lib/n.js', '/workspace/cc/sub/n.js']), 'n']);
      ops.push(['cp', '/workspace/cc', dst]);
    } else if (k === 'rm') ops.push([k, p, { recursive: r() < 0.6, force: r() < 0.3 }]);
    else if (k === 'rename' || k === 'cp' || k === 'copy') ops.push([k, p, pick(POOL)]);
    else if (k === 'utimes') ops.push([k, p, pick(TIMES)]);
    else ops.push([k, p]);
  }
  return ops;
}

// ---- running a sequence --------------------------------------------------------------------
/** The `FsSync` calls a sequence makes (rifty's interface: the layer's and the flat FS's). */
interface Fs {
  existsSync(p: string): boolean;
  readFileBytesSync(p: string): Uint8Array;
  writeFileSync(p: string, d: Uint8Array): void;
  readdirSync(p: string): readonly { name: string; isDirectory: boolean }[];
  mkdirSync(p: string, o: { recursive?: boolean }): void;
  rmSync(p: string, o: { recursive?: boolean; force?: boolean }): void;
  renameSync(s: string, d: string): void;
  cpSync(s: string, d: string, o?: { recursive?: boolean }): void;
  copyFileSync(s: string, d: string): void;
  utimes(p: string, a: number, m: number): void;
  statSync(p: string): {
    isFile: boolean;
    isDirectory: boolean;
    size?: number;
    nlink?: number;
    mtime?: number;
    atime?: number;
    metadata?: { ctime: number; birthtime: number };
  };
}
const stamp = (ms: number | undefined): number | string =>
  ms === undefined ? 'none' : ms < 1.7e12 ? Math.round(ms) : 'now';
const codeOf = (e: unknown): string => {
  const c = (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : `throw:${String((e as Error)?.message)}`;
};
function apply(fs: Fs, [k, p, a]: Op): string {
  try {
    if (k === 'mkdir') fs.mkdirSync(p, a as { recursive: boolean });
    else if (k === 'write') fs.writeFileSync(p, enc.encode(a as string));
    else if (k === 'hostwrite') {
      // A host writeFile: parents created (sandbox.ts).
      fs.mkdirSync(p.slice(0, p.lastIndexOf('/')) || '/', { recursive: true });
      fs.writeFileSync(p, enc.encode(a as string));
    } else if (k === 'rm') fs.rmSync(p, a as { recursive: boolean; force: boolean });
    else if (k === 'rename') fs.renameSync(p, a as string);
    else if (k === 'cp') fs.cpSync(p, a as string, { recursive: true });
    else if (k === 'copy') fs.copyFileSync(p, a as string);
    else if (k === 'utimes') fs.utimes(p, a as number, a as number);
    else if (k === 'read') return `=${dec.decode(fs.readFileBytesSync(p))}`;
    else if (k === 'readdir')
      return `=${fs
        .readdirSync(p)
        .map((d) => `${d.name}:${d.isDirectory ? 'd' : 'f'}`)
        .join(',')}`;
    else if (k === 'stat') {
      // The whole returned value but `ino` (renewed per realm by design), times stamped.
      const st = fs.statSync(p);
      return `=${JSON.stringify({
        f: st.isFile,
        d: st.isDirectory,
        size: st.size,
        nlink: st.nlink,
        m: stamp(st.mtime),
        a: stamp(st.atime),
        c: stamp(st.metadata?.ctime),
        b: stamp(st.metadata?.birthtime),
      })}`;
    }
    return 'ok';
  } catch (e) {
    return codeOf(e);
  }
}
/** The tree: kinds, bytes, every entry's mtime and birthtime (stamped), directories included. */
function treeOf(fs: Fs): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const d of fs.readdirSync(dir)) {
      const p = dir === '/' ? `/${d.name}` : `${dir}/${d.name}`;
      const st = fs.statSync(p);
      const t = `${stamp(st.mtime)} ${stamp(st.metadata?.birthtime)}`;
      if (st.isDirectory) {
        out[p] = `dir ${t}`;
        walk(p);
      } else out[p] = `file ${dec.decode(fs.readFileBytesSync(p))} ${t}`;
    }
  };
  walk('/');
  return out;
}
/** rifty's FS without a template, holding the same files: the oracle. */
function flat(): MemoryFsSync {
  const fs = new MemoryFsSync();
  for (const d of SUBDIRS) fs.mkdirSync(d, {});
  for (const [p, d] of FILES) fs.writeFileSync(p, d);
  for (const p of [...SUBDIRS, ...FILES.map(([q]) => q)]) fs.restoreStatSync(p, TIMES0);
  fs.mkdirSync('/workspace', {});
  return fs;
}

interface Construction {
  /** A fresh sandbox over the template, `/workspace` made by the host. */
  make(): Fs;
  /** Carried over the wire and rebuilt over a fresh template view (a run boundary). */
  rebuild(fs: Fs): Fs;
  /** What the wire carries, for «reads leave it fresh» (absent: not a wire design). */
  wire?(fs: Fs): unknown;
  /** The cap's count, and the same counted independently from the wire. */
  budgets?(fs: Fs): readonly [number, number];
  /** Untouched rows that do not describe what the FS holds under them. */
  audit?(fs: Fs): string[];
}

/** ADR-0567 §7's charge of one wire item, its bytes apart. */
const charge = (q: string): number =>
  384 + 8 * q.length + 80 * (q === '/' ? 0 : q.split('/').length - 1);

const PRODUCT: Construction = {
  make() {
    const fs = new LayeredFsSync(INDEX);
    fs.mkdirSync('/workspace', {});
    return fs;
  },
  rebuild: (fs) =>
    decodeLayeredState(CLASSES, INDEX, writeLayeredState(fs as LayeredFsSync, OPTS), OPTS),
  wire: (fs) => Buffer.from(writeLayeredState(fs as LayeredFsSync, OPTS)).toString('base64'),
  budgets(fs) {
    // ADR-0567 §7 over the wire: its bytes + a charge per explicit node (`/` included) and row.
    const bytes = writeLayeredState(fs as LayeredFsSync, OPTS);
    const { entries, rows } = readLayeredState(CLASSES, bytes, OPTS);
    let n = bytes.byteLength;
    for (const r of rows) n += charge(r.path);
    const walk = (q: string): void => {
      n += charge(q);
      if (entries.statSync(q).isDirectory)
        for (const d of entries.readdirSync(q)) walk(q === '/' ? `/${d.name}` : `${q}/${d.name}`);
    };
    walk('/');
    return [layeredStateBudget(fs as LayeredFsSync), n];
  },
  audit(fs) {
    // Each row stands for its template entry: under a `lazy` row the FS holds exactly that
    // template subtree (names, kinds, bytes, times), a `ref` row's file is that template file.
    const { rows } = readLayeredState(CLASSES, writeLayeredState(fs as LayeredFsSync, OPTS), OPTS);
    const bad: string[] = [];
    const same = (p: string, origin: string): void => {
      const st = fs.statSync(p);
      const e = INDEX.get(origin);
      const times = `${st.mtime} ${st.atime} ${st.metadata?.ctime} ${st.metadata?.birthtime}`;
      if (
        e === undefined ||
        e.dir !== st.isDirectory ||
        times !== `${e.mtimeMs} ${e.atimeMs} ${e.ctimeMs} ${e.birthtimeMs}`
      ) {
        bad.push(`${p} ≠ ${origin}`);
        return;
      }
      if (!e.dir) {
        if (dec.decode(fs.readFileBytesSync(p)) !== dec.decode(e.bytes)) bad.push(`${p} bytes`);
        return;
      }
      const names = fs.readdirSync(p).map((d) => d.name);
      if (names.join('/') !== INDEX.children(origin).join('/')) bad.push(`${p} children`);
      for (const n of names)
        same(p === '/' ? `/${n}` : `${p}/${n}`, origin === '/' ? `/${n}` : `${origin}/${n}`);
    };
    for (const r of rows) same(r.path, r.origin);
    return bad;
  },
};

const V1_CONSTRUCTION: Construction = {
  make() {
    const L = new V1.LayeredFs(V1.templateLayer(PROBE_PACK, PROBE_ROWS));
    L.mkdirSync('/workspace', {});
    return L;
  },
  rebuild(fs) {
    const d = (fs as V1.LayeredFs).difference();
    const M = new V1.LayeredFs(V1.templateLayer(PROBE_PACK, PROBE_ROWS));
    M.apply(d.entries, [...d.deleted]);
    return M;
  },
};
const V2_CONSTRUCTION: Construction = {
  make() {
    const L = new V2.LayeredFs(V2.templateLayer(PROBE_PACK, PROBE_ROWS));
    L.mkdirSync('/workspace', {});
    return L;
  },
  rebuild(fs) {
    const w = (fs as V2.LayeredFs).toWire();
    return V2.LayeredFs.fromWire(V2.templateLayer(PROBE_PACK, PROBE_ROWS), w.entries, w.refs);
  },
  wire(fs) {
    const w = (fs as V2.LayeredFs).toWire();
    return { tree: treeOf(w.entries), refs: w.refs.map((r) => r.slice(0, 3)) };
  },
};

const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The class check of one sequence; a throw of the layer where rifty's FS returns fails it. */
function differs(c: Construction, ops: readonly Op[], cut = Math.floor(ops.length / 2)): string[] {
  const why: string[] = [];
  try {
    const f = flat();
    const L = c.make();
    const fr = ops.map((o) => apply(f, o));
    const lr = ops.map((o) => apply(L, o));
    const flatTree = treeOf(f);
    if (!eq(fr, lr)) why.push(`calls ${JSON.stringify(lr)} ≠ ${JSON.stringify(fr)}`);
    if (!eq(treeOf(L), flatTree)) why.push('tree');
    if (!eq(treeOf(c.rebuild(L)), flatTree)) why.push('tree rebuilt from the wire');
    // A run boundary at `cut`: the rest of the sequence on the rebuilt sandbox.
    let M = c.make();
    const mr = ops.map((o, i) => {
      if (i === cut) M = c.rebuild(M);
      return apply(M, o);
    });
    if (!eq(mr, fr) || !eq(treeOf(M), flatTree)) why.push(`a run boundary at ${cut}`);
    for (const fs of [L, M]) {
      const b = c.budgets?.(fs);
      if (b !== undefined && b[0] !== b[1]) why.push(`cap count ${b[0]} ≠ wire ${b[1]}`);
      const bad = c.audit?.(fs) ?? [];
      if (bad.length > 0) why.push(`rows: ${bad.join(', ')}`);
    }
  } catch (e) {
    why.push(`layer threw ${codeOf(e)}`);
  }
  return why;
}
/** Reads alone (read, readdir, stat) and a read of every template file leave the wire fresh. */
function readsGrowTheState(c: Construction, ops: readonly Op[]): boolean {
  const L = c.make();
  const fresh = c.wire?.(L);
  for (const o of ops) if (o[0] === 'read' || o[0] === 'readdir' || o[0] === 'stat') apply(L, o);
  for (const [p] of FILES) apply(L, ['read', p]);
  return !eq(c.wire?.(L), fresh);
}
/** Greedy: drop calls while the sequence still fails. */
function minimize(c: Construction, ops: readonly Op[]): readonly Op[] {
  let cur = ops;
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < cur.length; i++) {
      const next = cur.filter((_, j) => j !== i);
      if (differs(c, next).length > 0) {
        cur = next;
        changed = true;
        break;
      }
    }
  }
  return cur;
}

/** Review N2's rows, S-a's `stat`, S-b's nested copy, review 5's failing copy: probe G's named rows. */
const NAMED: readonly (readonly Op[])[] = [
  [
    ['hostwrite', '/workspace/w/index.js', 'NEW'],
    ['write', '/workspace/w/lib', 'file'],
    ['hostwrite', '/workspace/w/f.js', 'f'],
    ['cp', '/workspace/w', '/node_modules/a'],
    ['read', '/node_modules/a/index.js'],
  ],
  [
    ['rename', '/node_modules/a', '/node_modules/c'],
    ['mkdir', '/node_modules/a', {}],
  ],
  [
    ['rm', '/node_modules/a/index.js', {}],
    ['mkdir', '/node_modules/a/index.js', {}],
    ['write', '/node_modules/a/index.js/k.js', 'k'],
  ],
  [
    ['rm', '/node_modules/a/lib', { recursive: true }],
    ['write', '/node_modules/a/lib', 'f'],
  ],
  [
    ['rename', '/node_modules/a', '/node_modules/c'],
    ['rename', '/node_modules/b', '/node_modules/a'],
  ],
  [['rename', '/node_modules/b/index.js', '/node_modules/a/index.js']],
  [
    ['hostwrite', '/workspace/w/lib/x.js', 'NEW'],
    ['cp', '/workspace/w', '/node_modules/a'],
    ['read', '/node_modules/a/lib/x.js'],
  ],
  [
    ['stat', '/node_modules/a'],
    ['stat', '/node_modules'],
  ],
];
const SEQUENCES = 3000;
const seeds = Array.from({ length: SEQUENCES }, (_, i) => i + 1);
/** Probe G's seeded boundary point per sequence. */
const cutOf = (seed: number, ops: readonly Op[]): number =>
  Math.floor(rng(seed + 7)() * ops.length);

describe('the layered FS equals rifty’s FS without a template (ADR-0572 §2, probe G)', () => {
  it('in every named regression', () => {
    const failing = NAMED.map((ops) => ({ ops, why: differs(PRODUCT, ops) })).filter(
      (r) => r.why.length > 0,
    );
    expect(failing).toEqual([]);
  });

  it(`in every one of ${SEQUENCES} generated sequences, and reading never grows the state`, () => {
    const before = packHash();
    let first: { seed: number; minimized: readonly Op[]; why: string[] } | undefined;
    let failed = 0;
    let grew = 0;
    for (const seed of seeds) {
      const ops = sequence(seed);
      if (readsGrowTheState(PRODUCT, ops)) grew++;
      const why = differs(PRODUCT, ops, cutOf(seed, ops));
      if (why.length === 0) continue;
      failed++;
      if (first === undefined) {
        const minimized = minimize(PRODUCT, ops);
        first = { seed, minimized, why: differs(PRODUCT, minimized) };
      }
    }
    expect({ failed, grew, first }).toEqual({ failed: 0, grew: 0, first: undefined });
    // Nothing ever writes the shared template bytes.
    expect(packHash()).toBe(before);
  }, 300_000);
});

describe('the oracle fails the designs ADR-0572 rejected', () => {
  it('an existence-derived difference (layered-v1) differs from rifty’s FS', () => {
    const failed = seeds.filter((seed) => {
      const ops = sequence(seed);
      return differs(V1_CONSTRUCTION, ops, cutOf(seed, ops)).length > 0;
    }).length;
    const named = NAMED.filter((ops) => differs(V1_CONSTRUCTION, ops).length > 0).length;
    // Probe G: 721 / 3 000, 7 / 8 named rows.
    expect({ failed: failed > 0, named: named > 0 }).toEqual({ failed: true, named: true });
  }, 300_000);

  it('every held node on the wire (layered-v2): reading grows the state', () => {
    const grew = seeds.filter((seed) => readsGrowTheState(V2_CONSTRUCTION, sequence(seed))).length;
    // Probe G: 3 000 / 3 000.
    expect(grew).toBeGreaterThan(0);
  }, 300_000);
});
