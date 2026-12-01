/**
 * The template layer inside a guest (ADR-0572 §2–3): probe G's seeded sequences run by guest code
 * through `node:fs`, each in a fresh isolate, over the layer and over the same files without a
 * template (rifty's `MemoryFsSync`, the oracle). Equal: what every call returned or threw, the
 * tree the guest sees at the end, and the tree the run's end state rebuilds in the consumer.
 */
import {
  decodeLayeredState,
  restoreFs,
  snapshotFs,
  writeLayeredState,
} from '@riftydev/isolate-guest';
import { LayeredFsSync, MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import {
  INDEX,
  type Op,
  PACK,
  enc,
  flat,
  sequence,
  treeOf,
  wideSequence,
} from '../../isolate-guest/tests/fixtures/layer-sequences.ts';
import { type CallSpec, Pool } from '../src/pool.ts';

const BIG = { maxBytes: 1 << 26 };
const CLASSES = { LayeredFsSync, MemoryFsSync };
const SEEDS = 200;

/** The guest's program: the ops through `node:fs`, then the tree, as one JSON line. */
const program = (ops: readonly Op[]): string => `
const fs = require('fs');
const ops = ${JSON.stringify(ops)};
const stamp = (ms) => (ms < 1.7e12 ? Math.round(ms) : 'now');
const stat = (p) => {
  const s = fs.statSync(p);
  return { f: s.isFile(), d: s.isDirectory(), size: s.size, nlink: s.nlink, m: stamp(s.mtimeMs), a: stamp(s.atimeMs), c: stamp(s.ctimeMs), b: stamp(s.birthtimeMs) };
};
const apply = ([k, p, a]) => {
  try {
    if (k === 'mkdir') fs.mkdirSync(p, a);
    else if (k === 'write') fs.writeFileSync(p, a);
    else if (k === 'hostwrite') {
      fs.mkdirSync(p.slice(0, p.lastIndexOf('/')) || '/', { recursive: true });
      fs.writeFileSync(p, a);
    } else if (k === 'rm') fs.rmSync(p, a);
    else if (k === 'rename') fs.renameSync(p, a);
    else if (k === 'cp') fs.cpSync(p, a, { recursive: true });
    else if (k === 'copy') fs.copyFileSync(p, a);
    else if (k === 'utimes') fs.utimesSync(p, a / 1000, a / 1000);
    else if (k === 'read') return fs.readFileSync(p, 'utf8');
    else if (k === 'readdir') return fs.readdirSync(p, { withFileTypes: true }).map((d) => d.name + ':' + d.isDirectory());
    else if (k === 'stat') return stat(p);
    return 'ok';
  } catch (e) {
    return e.code + ': ' + e.message;
  }
};
const results = ops.map(apply);
const tree = {};
const walk = (d) => {
  for (const n of fs.readdirSync(d).sort()) {
    const p = d === '/' ? '/' + n : d + '/' + n;
    if (p === '/workspace/run.cjs') continue;
    const s = stat(p);
    tree[p] = s.d ? s : [s, fs.readFileSync(p, 'utf8')];
    if (s.d) walk(p);
  }
};
walk('/');
console.log(JSON.stringify({ results, tree }));
`;
const spec = (state: Uint8Array, layered: boolean): CallSpec => ({
  allowSharedArrayBuffer: false,
  code: '',
  timeoutMs: 30_000,
  memoryLimitMb: 64,
  maxOutputBytes: 1 << 20,
  sandbox: {
    path: '/workspace/run.cjs',
    args: [],
    maxFsBytes: BIG.maxBytes,
    state: () => state,
    ...(layered ? { template: { key: 'sequences', pack: PACK } } : {}),
  },
});

describe('guest code over the layer, in fresh isolates', () => {
  it(`${SEEDS} narrow and ${SEEDS} wide generated sequences equal rifty's FS without a template: calls, the guest's tree, the state taken`, async () => {
    const pool = new Pool();
    const one = async (seed: number, ops: readonly Op[]) => {
      const code = enc.encode(program(ops));
      const over = new LayeredFsSync(INDEX);
      over.mkdirSync('/workspace', {});
      over.writeFileSync('/workspace/run.cjs', code);
      const plain = flat();
      plain.writeFileSync('/workspace/run.cjs', code);
      const [a, b] = await Promise.all([
        pool.run(spec(writeLayeredState(over, BIG), true)),
        pool.run(spec(snapshotFs(plain, { template: null, ...BIG }), false)),
      ]);
      const ends = { exitCode: 0, stderr: '', stdout: expect.stringContaining('"tree"') };
      expect(a, `seed ${seed}`).toMatchObject(ends);
      expect(a.stdout, `seed ${seed}`).toBe(b.stdout);
      const kept = new MemoryFsSync();
      restoreFs(kept, b.state as Uint8Array, { template: null, ...BIG });
      const layered = decodeLayeredState(CLASSES, INDEX, a.state as Uint8Array, BIG);
      expect(treeOf(layered), `seed ${seed}`).toEqual(treeOf(kept));
    };
    // The wide grammar's undone write, times and aliases are not `node:fs` calls.
    const wide = (seed: number) =>
      wideSequence(seed).filter(
        (o) => !['refused', 'restamp', 'retime', 'alias', 'aliases'].includes(o[0]),
      );
    for (let seed = 1; seed <= SEEDS; seed++)
      await Promise.all([one(seed, sequence(seed)), one(seed, wide(seed))]);
  }, 300_000);
});
