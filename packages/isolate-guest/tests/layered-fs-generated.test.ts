/**
 * The template layer's acceptance (ADR-0572 §2, probe G of
 * `docs/backlog/distribution/reference/isolate-host-sandbox-template-probes/`): seeded sequences
 * of `mkdir`, write, a host write, `rm`, `rename`, `cpSync`, `copyFileSync`, `utimes`, read,
 * `readdir` and `stat` over a small template run on rifty's FS WITHOUT a template holding the same
 * files (`MemoryFsSync`, the oracle) and on a layered construction. Equal in every sequence:
 * every call's whole returned value (`stat` but `ino`), the tree, the tree carried over the wire
 * and rebuilt over a fresh template view, the same with a rebuild at a seeded point (a run
 * boundary), every untouched row against the template entry it names; the cap's count against the
 * oracle's own codec budget after every call; and the sequence's reads alone (and a read of every
 * template file) leave the wire a fresh sandbox's. The shared template bytes never change.
 *
 * Constructions: the product's `LayeredFsSync` over the product's wire (must pass every
 * sequence) and the two the design rejected (`fixtures/rejected-layers/`: an existence-derived
 * difference, and every held node on the wire) — the oracle's teeth: each must fail it.
 */
import { createHash } from 'node:crypto';
import { LayeredFsSync, MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { snapshotBudget } from '../src/snapshot.ts';
import {
  decodeLayeredState,
  layeredStateBudget,
  readLayeredState,
  writeLayeredState,
} from '../src/template-layer.ts';
import {
  FILES,
  type Fs,
  INDEX,
  type Op,
  PACK,
  SUBDIRS,
  T0,
  TIMES0,
  dec,
  enc,
  flat,
  rng,
  sequence,
  stamp,
  treeOf,
  wideSequence,
} from './fixtures/layer-sequences.ts';
import * as V1 from './fixtures/rejected-layers/layered-v1.ts';
import * as V2 from './fixtures/rejected-layers/layered-v2.ts';

const OPTS = { maxBytes: 1 << 30 };
const CLASSES = { LayeredFsSync, MemoryFsSync };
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

// ---- running a sequence --------------------------------------------------------------------
const codeOf = (e: unknown): string => {
  const c = (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : `throw:${String((e as Error)?.message)}`;
};
/** `sandbox.ts`'s host write over the cap: made, then undone (times of the chain, bytes, created dirs). */
function refusedWrite(fs: Fs, target: string, bytes: Uint8Array): void {
  const chain: string[] = [];
  for (let at = 0; at !== -1; at = target.indexOf('/', at + 1)) {
    const p = target.slice(0, at) || '/';
    if (fs.existsSync(p) && !chain.includes(p)) chain.push(p);
  }
  if (fs.existsSync(target) && !chain.includes(target)) chain.push(target);
  const kept = chain.map((p) => {
    const st = fs.statSync(p);
    return [
      p,
      {
        mtimeMs: st.mtime as number,
        atimeMs: st.atime as number,
        ctimeMs: st.metadata?.ctime as number,
        birthtimeMs: st.metadata?.birthtime as number,
      },
    ] as const;
  });
  const previous =
    fs.existsSync(target) && fs.statSync(target).isFile ? fs.readFileBytesSync(target) : undefined;
  const parent = target.slice(0, target.lastIndexOf('/')) || '/';
  let created: string | undefined;
  for (let at = parent.indexOf('/', 1); parent !== '/'; at = parent.indexOf('/', at + 1)) {
    const p = at === -1 ? parent : parent.slice(0, at);
    if (!fs.existsSync(p)) {
      created = p;
      break;
    }
    if (at === -1) break;
  }
  fs.mkdirSync(parent, { recursive: true });
  fs.writeFileSync(target, bytes);
  if (previous === undefined) fs.rmSync(target, { force: true });
  else fs.writeFileSync(target, previous);
  if (created !== undefined) fs.rmSync(created, { recursive: true, force: true });
  for (const [p, t] of kept) fs.restoreStatSync?.(p, t);
}
function apply(fs: Fs, [k, p, a]: Op): string {
  try {
    if (k === 'mkdir') fs.mkdirSync(p, a as { recursive: boolean });
    else if (k === 'write') fs.writeFileSync(p, enc.encode(a as string));
    else if (k === 'hostwrite') {
      // A host writeFile: parents created (sandbox.ts).
      fs.mkdirSync(p.slice(0, p.lastIndexOf('/')) || '/', { recursive: true });
      fs.writeFileSync(p, enc.encode(a as string));
    } else if (k === 'refused') refusedWrite(fs, p, enc.encode(a as string));
    else if (k === 'restamp') fs.restoreStatSync?.(p, TIMES0);
    else if (k === 'retime')
      fs.restoreStatSync?.(p, {
        mtimeMs: a as number,
        atimeMs: a as number,
        ctimeMs: a as number,
        birthtimeMs: a as number,
      });
    else if (k === 'aliases')
      for (let i = 0; i < (a as number); i++) {
        fs.writeFileSync(`/workspace/al${i}`, fs.readFileBytesSync(p));
        fs.restoreStatSync?.(`/workspace/al${i}`, TIMES0);
      }
    else if (k === 'alias') {
      // What a guest's own `slice` and clock can make of `copyFileSync`.
      fs.writeFileSync(a as string, fs.readFileBytesSync(p));
      fs.restoreStatSync?.(a as string, TIMES0);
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
interface Construction {
  /** A fresh sandbox over the template, `/workspace` made by the host. */
  make(): Fs;
  /** Carried over the wire and rebuilt over a fresh template view (a run boundary). */
  rebuild(fs: Fs): Fs;
  /** What the wire carries, for «reads leave it fresh» (absent: not a wire design). */
  wire?(fs: Fs): unknown;
  /** Untouched rows that do not describe what the FS holds under them. */
  audit?(fs: Fs): string[];
}

const PRODUCT: Construction = {
  make() {
    const fs = new LayeredFsSync(INDEX);
    fs.mkdirSync('/workspace', {});
    return fs;
  },
  rebuild: (fs) =>
    decodeLayeredState(CLASSES, INDEX, writeLayeredState(fs as LayeredFsSync, OPTS), OPTS),
  wire: (fs) => Buffer.from(writeLayeredState(fs as LayeredFsSync, OPTS)).toString('base64'),
  audit(fs) {
    // Each row stands for its template entry: under a `lazy` row the FS holds exactly that
    // template subtree (names, kinds, bytes, times), a `ref` row's file is that template file.
    const { rows } = readLayeredState(
      CLASSES,
      INDEX,
      writeLayeredState(fs as LayeredFsSync, OPTS),
      OPTS,
    );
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
  // A directory with its template's times again, but another's children: a swap, an extra, a loss.
  [
    ['rename', '/node_modules/a/lib/x.js', '/node_modules/a/lib/t'],
    ['rename', '/node_modules/a/lib/y.js', '/node_modules/a/lib/x.js'],
    ['rename', '/node_modules/a/lib/t', '/node_modules/a/lib/y.js'],
    ['restamp', '/node_modules/a/lib'],
  ],
  [
    ['write', '/node_modules/a/lib/z.js', 'z'],
    ['restamp', '/node_modules/a/lib'],
  ],
  [
    ['rm', '/node_modules/a/lib/x.js', {}],
    ['restamp', '/node_modules/a/lib'],
  ],
  // Other times on a directory nothing else touched, a read one and one that was not.
  [['retime', '/node_modules/a/lib', 1_610_000_000_000]],
  [
    ['readdir', '/node_modules/a/lib'],
    ['retime', '/node_modules/a/lib', 1_610_000_000_000],
  ],
  // The source of a copy grows while it is copied: into a directory of the template not yet there.
  [
    ['hostwrite', '/node_modules/a/a/b/sub/s.js', 'NEW'],
    ['mkdir', '/node_modules/a/b', {}],
    ['cp', '/node_modules/a', '/node_modules'],
    ['read', '/node_modules/b/sub/s.js'],
  ],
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
/** The state's count against the oracle's own budget (ADR-0567 §7): equal after every call. */
function countDiffers(ops: readonly Op[]): string | undefined {
  const f = flat();
  let L = PRODUCT.make() as LayeredFsSync;
  for (const [i, o] of ops.entries()) {
    apply(f, o);
    apply(L, o);
    if (i === ops.length >> 1) L = PRODUCT.rebuild(L) as LayeredFsSync;
    const [a, b] = [layeredStateBudget(L, INDEX), snapshotBudget(f)];
    if (a !== b) return `${a} ≠ ${b} after ${JSON.stringify(ops.slice(0, i + 1))}`;
    // What the count admits the writer writes and the reader takes back.
    try {
      const bytes = writeLayeredState(L, { maxBytes: a + INDEX.slack });
      decodeLayeredState(CLASSES, INDEX, bytes, { maxBytes: a });
    } catch (e) {
      return `${codeOf(e)} after ${JSON.stringify(ops.slice(0, i + 1))}`;
    }
  }
  return undefined;
}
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

  it(`in every one of ${SEQUENCES} wide ones: \`/\` in the pool, refused and failing calls, undone writes`, () => {
    const before = packHash();
    let failed = 0;
    let first: { seed: number; minimized: readonly Op[]; why: string[] } | undefined;
    for (const seed of seeds) {
      const ops = wideSequence(seed);
      const why = differs(PRODUCT, ops, cutOf(seed, ops));
      if (why.length === 0) continue;
      failed++;
      if (first === undefined) {
        const minimized = minimize(PRODUCT, ops);
        first = { seed, minimized, why: differs(PRODUCT, minimized) };
      }
    }
    expect({ failed, first }).toEqual({ failed: 0, first: undefined });
    expect(packHash()).toBe(before);
  }, 300_000);

  it(`its count is the oracle’s own budget after every call of ${SEQUENCES} narrow and wide sequences`, () => {
    const wrong = [...seeds.map(sequence), ...seeds.map(wideSequence)]
      .map(countDiffers)
      .filter((x) => x !== undefined);
    expect({ failed: wrong.length, first: wrong[0] }).toEqual({ failed: 0, first: undefined });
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
