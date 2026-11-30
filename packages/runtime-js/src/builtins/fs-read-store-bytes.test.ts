/**
 * An async path read decodes the store's own bytes (ADR-0082: no copy before the decode), in the turn
 * that read them: `MemoryFsSync` lends its bytes, and a WASI `fd_write` writes into them in place
 * (`runtime-wasi` `syscalls/fd.ts`), so a decode in the settling turn would report bytes the read did
 * not see. With no encoding the result is an owned Buffer.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, expect, it, vi } from 'vitest';
import { resetSyncMirror, setSyncMirror } from './fs-sync-mirror.ts';
import { promises, readFile } from './fs.ts';

afterEach(() => {
  resetSyncMirror();
  vi.restoreAllMocks();
});

const text = new TextEncoder();
const store = (): MemoryFsSync => {
  const fs = new MemoryFsSync();
  fs.writeFileSync('/a.txt', text.encode('abc'));
  setSyncMirror(fs);
  return fs;
};
const forms = {
  callback: (o: object) =>
    new Promise((resolve, reject) =>
      readFile('/a.txt', o, (e: unknown, v: unknown) => (e ? reject(e) : resolve(v))),
    ),
  promise: (o: object) => promises.readFile('/a.txt', o),
};

for (const [form, read] of Object.entries(forms))
  for (const signal of [undefined, new AbortController().signal]) {
    const row = `${form}${signal ? ' signal' : ''}`;
    it(`${row}: the encoded read decodes the store's own bytes`, async () => {
      const own = store().readFileBytesSync('/a.txt');
      const decode = vi.spyOn(TextDecoder.prototype, 'decode');
      expect(await read({ encoding: 'utf8', ...(signal && { signal }) })).toBe('abc');
      expect(decode.mock.calls.some(([view]) => view === own)).toBe(true);
    });
    for (const encoding of ['utf8', null])
      it(`${row} ${encoding}: a write into the bytes after the read is not seen`, async () => {
        const fs = store();
        const own = fs.readFileBytesSync('/a.txt');
        const inner = fs.readFileBytesSync.bind(fs);
        vi.spyOn(fs, 'readFileBytesSync').mockImplementation((path) => {
          const bytes = inner(path);
          queueMicrotask(() => own.fill(0x7a)); // after the operation's turn, before its completion
          return bytes;
        });
        const out = (await read({ encoding, ...(signal && { signal }) })) as { toString(): string };
        expect([out.toString(), own[0]]).toEqual(['abc', 0x7a]);
      });
  }
