/**
 * A path read that fails after its open, with a signal aborted meanwhile: the abort wins, as in Node
 * (its `checkAborted` comes before its read). The store answers through the real sync-RPC client and
 * the owner's real `fs.*` handlers over a `MemoryFsSync`; only the read of `x.txt` after its open
 * (`fs.readFileHead`) gets an `EIO`, as a disk would. Node: `/proc/self/mem` (open succeeds, read
 * `EIO`), aborted in the same tick → `ABORT_ERR`; not aborted → `EIO`.
 */
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it } from 'vitest';
import { installRuntimeJsFsHandlers } from '../ipc/fs-handlers.ts';
import { installTestSyncRpcFs } from '../ipc/sync-rpc-fs-test-api.ts';
import { resetSyncMirror } from './fs-sync-mirror.ts';
import { promises, readFile } from './fs.ts';

afterEach(() => resetSyncMirror());

function storeFailingReadOf(path: string): void {
  const owner = new MemoryFsSync();
  owner.writeFileSync(path, new TextEncoder().encode('abc'));
  const handlers = new Map<string, (payload: unknown) => unknown>();
  installRuntimeJsFsHandlers(
    { register: (method: string, h: (p: unknown) => unknown) => handlers.set(method, h) } as never,
    () => owner,
  );
  installTestSyncRpcFs((method, payload) => {
    if (method === 'fs.readFileHead' && (payload as { path?: unknown }).path === path)
      throw Object.assign(new Error(`EIO: ${path}`), { name: 'VfsError', code: 'EIO', path });
    const handler = handlers.get(method);
    if (handler === undefined) throw new Error(`missing handler: ${method}`);
    return handler(payload);
  });
}

const code = (e: unknown) => (e as { code?: unknown } | null)?.code ?? 'ok';
const forms = {
  callback: (signal: AbortSignal) =>
    new Promise((resolve) => readFile('/x.txt', { signal }, (e: unknown) => resolve(code(e)))),
  promise: (signal: AbortSignal) => promises.readFile('/x.txt', { signal }).then(code, code),
};

describe('a read failing after its open: an abort wins, as in Node', () => {
  for (const [form, read] of Object.entries(forms)) {
    it(`${form}: aborted in the same tick → ABORT_ERR; not aborted → EIO`, async () => {
      storeFailingReadOf('/x.txt');
      const live = new AbortController();
      expect(await read(live.signal)).toBe('EIO');
      const ac = new AbortController();
      const aborted = read(ac.signal);
      ac.abort();
      expect(await aborted).toBe('ABORT_ERR');
    });
  }
});
