import type { FsSync } from '@riftydev/vfs';
/**
 * An fd write costs the bytes written (ADR-0576 §2, correction 2026-12-09), proven at the FsSync seam: every
 * byte that crosses it in either direction is counted. The measured cause (2026-12-09): 245 `writeSync`s of
 * 9563 B moved 285 838 070 B out of and 288 181 005 B into the store for a 2 342 935 B payload — each call read
 * the whole file and wrote it back. Now: the payload in, nothing out, one range call per write.
 */
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import fs from './fs.ts';

interface Tally {
  into: number;
  out: number;
  readonly calls: Map<string, number>;
}

/** The real store behind a counter: bytes handed to it, bytes handed back, calls by method. */
function counted(): Tally {
  const tally: Tally = { into: 0, out: 0, calls: new Map() };
  const store = new MemoryFsSync();
  const size = (v: unknown): number => (v instanceof Uint8Array ? v.byteLength : 0);
  setSyncMirror(
    new Proxy(store, {
      get(target, key, receiver) {
        const member = Reflect.get(target, key, receiver);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]) => {
          tally.calls.set(String(key), (tally.calls.get(String(key)) ?? 0) + 1);
          for (const a of args) tally.into += size(a);
          const value = Reflect.apply(member, target, args);
          tally.out += size(value);
          return value;
        };
      },
    }) as FsSync,
  );
  return tally;
}
const reset = (t: Tally) => {
  t.into = 0;
  t.out = 0;
  t.calls.clear();
};
const chunk = new Uint8Array(9563).fill(7);
const N = 245;

afterEach(() => resetSyncMirror());

describe('fd writes cost the bytes written, at the FsSync seam', () => {
  it('writeSync: 245 × 9563 B in, nothing out, one range call each', () => {
    const t = counted();
    const fd = fs.openSync('/log', 'w');
    reset(t);
    for (let i = 0; i < N; i++) fs.writeSync(fd, chunk);
    expect([t.into, t.out, Object.fromEntries(t.calls)]).toEqual([
      N * chunk.length,
      0,
      { writeFileRangeSync: N },
    ]);
    fs.closeSync(fd);
    expect(fs.statSync('/log').size).toBe(N * chunk.length);
  });

  it('one byte into a 64 MiB file crosses as one byte', () => {
    const t = counted();
    fs.writeFileSync('/big', new Uint8Array(64 << 20));
    const fd = fs.openSync('/big', 'r+');
    reset(t);
    fs.writeSync(fd, new Uint8Array([1]), 0, 1, 32 << 20);
    expect([t.into, t.out]).toEqual([1, 0]);
    fs.closeSync(fd);
  });

  it('appendFileSync, writeFileSync(fd), writevSync: their bytes, not the file’s', () => {
    const t = counted();
    fs.writeFileSync('/a', new Uint8Array(1 << 20));
    const fd = fs.openSync('/a', 'r+');
    reset(t);
    for (let i = 0; i < N; i++) fs.appendFileSync('/a', chunk);
    for (let i = 0; i < 10; i++) fs.writeFileSync(fd, chunk);
    fs.writevSync(fd, [chunk, chunk]);
    expect([t.into, t.out]).toEqual([(N + 12) * chunk.length, 0]);
    expect(t.calls.get('readFileBytesSync') ?? 0).toBe(0);
    fs.closeSync(fd);
  });

  it('FileHandle.write and appendFile: their bytes', async () => {
    const t = counted();
    fs.writeFileSync('/h', new Uint8Array(1 << 20));
    const fh = await fs.promises.open('/h', 'r+');
    reset(t);
    for (let i = 0; i < 20; i++) await fh.write(chunk);
    await fh.appendFile(chunk);
    expect([t.into, t.out]).toEqual([21 * chunk.length, 0]);
    await fh.close();
  });

  it('a write stream: each burst its bytes, never a re-read of the file', async () => {
    const t = counted();
    fs.writeFileSync('/s', new Uint8Array(1 << 20));
    reset(t);
    for (const flags of ['a', 'r+']) {
      const ws = fs.createWriteStream('/s', { flags });
      for (let i = 0; i < 20; i++) {
        ws.write(chunk);
        await new Promise((r) => setTimeout(r, 0)); // a burst a macrotask
      }
      await new Promise((r) => ws.end(r));
    }
    expect([t.into, t.out, t.calls.get('readFileBytesSync') ?? 0]).toEqual([
      40 * chunk.length,
      0,
      0,
    ]);
  });
});
