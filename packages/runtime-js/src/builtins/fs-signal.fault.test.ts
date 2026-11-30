/**
 * Declared (backlog runtime-js/fs-async-op-io-rounds): a path read that fails in the store for a
 * reason other than a directory's `EISDIR` reports that failure even if its signal was aborted —
 * rifty cannot tell whether it came before or after the open; Node, which opens first, reports
 * `ABORT_ERR` when the failure came after its open. Through the real sync-RPC client and the owner's
 * real `fs.*` handlers over a `MemoryFsSync` (a disk's or another party's failure injected at the
 * owner's reply): an `EIO` on the read, and the file unlinked by another party after the first chunk
 * of a 3 MiB read. Node's lines, and the context they were measured in:
 * `fs-signal.fault.test-helper.ts`, run here in real Node.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimeJsFsHandlers } from '../ipc/fs-handlers.ts';
import { installTestSyncRpcFs } from '../ipc/sync-rpc-fs-test-api.ts';
import { readFailureAfterOpen, readFailureAfterOpenNode } from './fs-signal.fault.test-helper.ts';
import { resetSyncMirror } from './fs-sync-mirror.ts';
import { promises, readFile } from './fs.ts';

afterEach(() => resetSyncMirror());

function owner(
  path: string,
  bytes: Uint8Array,
  fault: (method: string, store: MemoryFsSync) => void,
) {
  const store = new MemoryFsSync();
  store.writeFileSync(path, bytes);
  const handlers = new Map<string, (payload: unknown) => unknown>();
  installRuntimeJsFsHandlers(
    { register: (method: string, h: (p: unknown) => unknown) => handlers.set(method, h) } as never,
    () => store,
  );
  installTestSyncRpcFs((method, payload) => {
    if ((payload as { path?: unknown }).path === path) fault(method, store);
    const handler = handlers.get(method);
    if (handler === undefined) throw new Error(`missing handler: ${method}`);
    return handler(payload);
  });
}

const eio = (path: string) => (method: string) => {
  if (method === 'fs.readFileHead')
    throw Object.assign(new Error(`EIO: ${path}`), { name: 'VfsError', code: 'EIO', path });
};
const unlinkAfterFirstChunk = (path: string) => (method: string, store: MemoryFsSync) => {
  if (method === 'fs.readChunk' && store.existsSync(path)) store.rmSync(path, { force: true });
};

const code = (e: unknown, v?: { length: number }) =>
  e ? ((e as { code?: unknown }).code ?? 'error') : `ok ${v?.length}`;
const forms = {
  callback: (signal: AbortSignal) =>
    new Promise((resolve) =>
      readFile('/x.bin', { signal }, (e: unknown, v?: { length: number }) => resolve(code(e, v))),
    ),
  promise: (signal: AbortSignal) =>
    promises.readFile('/x.bin', { signal }).then(
      (v) => code(null, v),
      (e) => code(e),
    ),
};
const run = async (read: (s: AbortSignal) => Promise<unknown>, abort: boolean) => {
  const ac = new AbortController();
  const out = read(ac.signal);
  if (abort) ac.abort();
  return out;
};

describe('declared: a store failure other than EISDIR is reported even when aborted', () => {
  // `/proc/self/mem` is Linux's.
  it.runIf(process.platform === 'linux')(
    'Node: the failure live, ABORT_ERR aborted',
    () => {
      const cwd = mkdtempSync(join(tmpdir(), 'rifty-read-failure-'));
      try {
        const out = execFileSync(process.execPath, ['-e', readFailureAfterOpen], { cwd });
        expect(out.toString()).toBe(readFailureAfterOpenNode);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    30_000,
  );
  for (const [form, read] of Object.entries(forms)) {
    it(`${form}: EIO, live and aborted`, async () => {
      owner('/x.bin', new Uint8Array([1, 2, 3]), eio('/x.bin'));
      expect([await run(read, false), await run(read, true)]).toEqual(['EIO', 'EIO']);
    });
    it(`${form}: unlinked after its first chunk, live and aborted: ENOENT`, async () => {
      const big = new Uint8Array(3 * 1024 * 1024);
      owner('/x.bin', big, unlinkAfterFirstChunk('/x.bin'));
      const live = await run(read, false);
      owner('/x.bin', big, unlinkAfterFirstChunk('/x.bin'));
      expect([live, await run(read, true)]).toEqual(['ENOENT', 'ENOENT']);
    });
  }
});
