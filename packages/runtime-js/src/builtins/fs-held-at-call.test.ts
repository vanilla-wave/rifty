/**
 * A buffer detached or shrunk below the request between an async fd call and its I/O (Node v24.16.0: a plain buffer's `transfer()` keeps the memory (the bytes written, the moved buffer filled), a resizable one's races (`EFAULT` or stale bytes), a `resize()` writes zeros past the new length, `writeFile` writes its first 512 KiB chunk then rejects `RangeError`).
 * rifty cannot follow moved memory: each entry refuses by name, never writes or reads 0 bytes. A range left
 * intact: parity `fs/fd-arguments-mutated-after-call`.
 */
import { MemoryFsSync, resetSyncMirror, setSyncMirror } from '@riftydev/vfs/internal';
import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from './fs.ts';

beforeEach(() => {
  setSyncMirror(new MemoryFsSync());
  fs.writeFileSync('/f', 'abcdefgh');
});
afterEach(() => resetSyncMirror());

const named = (feature: string) =>
  expect.objectContaining({
    name: 'NotImplementedError',
    feature: `${feature}.bufferDetachedInFlight`,
  });
/** ES2024's `ArrayBuffer` members; the package's lib is ES2022. */
interface Movable extends ArrayBuffer {
  transfer(): ArrayBuffer;
  resize(length: number): void;
}
const Resizable = ArrayBuffer as unknown as new (
  n: number,
  o: { maxByteLength: number },
) => Movable;
const moved = (view: Uint8Array): ArrayBuffer => (view.buffer as Movable).transfer();
const resizable = (): Uint8Array => {
  const view = new Uint8Array(new Resizable(3, { maxByteLength: 16 }));
  view.set([88, 89, 90]);
  return view;
};
const callback = (call: (cb: (e: unknown) => void) => void): Promise<unknown> =>
  new Promise((resolve) => call(resolve));

it('FileHandle members refuse a buffer detached or shrunk in flight; the file is untouched', async () => {
  const fh = await fs.promises.open('/f', 'r+');
  try {
    let b = new Uint8Array([88, 89, 90]);
    let p: Promise<unknown> = fh.write(b, 0, 3, 0);
    moved(b);
    await expect(p).rejects.toEqual(named('fs.FileHandle.write'));
    const r = resizable();
    p = fh.write(r, 0, 3, 0);
    (r.buffer as Movable).resize(1);
    await expect(p).rejects.toEqual(named('fs.FileHandle.write'));
    b = new Uint8Array(4);
    p = fh.read(b, 0, 4, 0);
    moved(b);
    await expect(p).rejects.toEqual(named('fs.FileHandle.read'));
    const second = new Uint8Array([2]);
    p = fh.writev([new Uint8Array([1]), second], 0);
    moved(second);
    await expect(p).rejects.toEqual(named('fs.FileHandle.writev'));
    const into = new Uint8Array(2);
    p = fh.readv([into], 0);
    moved(into);
    await expect(p).rejects.toEqual(named('fs.FileHandle.readv'));
    const big = new Uint8Array(1024 * 1024).fill(81);
    p = fh.writeFile(big);
    moved(big);
    await expect(p).rejects.toEqual(named('fs.FileHandle.writeFile'));
  } finally {
    await fh.close();
  }
  expect(fs.readFileSync('/f', 'latin1')).toBe('abcdefgh');
});

it('fs.write/read/writev/readv refuse a buffer detached in flight through the callback', async () => {
  const fd = fs.openSync('/f', 'r+');
  try {
    let b = new Uint8Array([88, 89, 90]);
    let done = callback((cb) => fs.write(fd, b, 0, 3, 0, cb));
    moved(b);
    expect(await done).toEqual(named('fs.write'));
    b = new Uint8Array(4);
    done = callback((cb) => fs.read(fd, b, 0, 4, 0, cb));
    moved(b);
    expect(await done).toEqual(named('fs.read'));
    const one = new Uint8Array([1]);
    done = callback((cb) => fs.writev(fd, [one], 0, cb));
    moved(one);
    expect(await done).toEqual(named('fs.writev'));
    const into = new Uint8Array(2);
    done = callback((cb) => fs.readv(fd, [into], 0, cb));
    moved(into);
    expect(await done).toEqual(named('fs.readv'));
    expect(fs.readFileSync('/f', 'latin1')).toBe('abcdefgh');
  } finally {
    fs.closeSync(fd);
  }
});
