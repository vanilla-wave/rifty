/**
 * The VFS calls of `readFile`/`writeFile`/`appendFile`, callback and `fs.promises`, with and without
 * a `signal`, on a `MemoryFsSync` and through the real sync-RPC client (the owner's real handlers):
 * main's, call for call — a signal adds none, a read stays one store call (its phases are the
 * store's: `VfsError.syscall`). `MAIN` measured on origin/main `784e4398c` (PR #494, 2026-11-29).
 */
import type { FsSync } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { expect, it } from 'vitest';
import { installRuntimeJsFsHandlers } from '../ipc/fs-handlers.ts';
import { installTestSyncRpcFs } from '../ipc/sync-rpc-fs-test-api.ts';
import { resetSyncMirror, setSyncMirror } from './fs-sync-mirror.ts';
import { appendFile, promises, readFile, writeFile } from './fs.ts';

const cb = (run: (done: (e: unknown) => void) => void) =>
  new Promise<void>((resolve) => run(() => resolve()));
const calls: Record<string, (o: object) => Promise<unknown>> = {
  readFile: (o) => cb((d) => readFile('/a.txt', o, d)),
  'readFile missing': (o) => cb((d) => readFile('/m.txt', o, d)),
  writeFile: (o) => cb((d) => writeFile('/a.txt', 'x', o, d)),
  appendFile: (o) => cb((d) => appendFile('/a.txt', 'x', o, d)),
  'promises.readFile': (o) => promises.readFile('/a.txt', o).catch(() => {}),
  'promises.readFile missing': (o) => promises.readFile('/m.txt', o).catch(() => {}),
  'promises.writeFile': (o) => promises.writeFile('/a.txt', 'x', o).catch(() => {}),
  'promises.appendFile': (o) => promises.appendFile('/a.txt', 'x', o).catch(() => {}),
};

function counted(inner: FsSync, log: string[]): FsSync {
  return new Proxy(inner, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        log.push(String(key));
        return Reflect.apply(value, target, args);
      };
    },
  });
}

it("a signal adds no store call; every call is main's", async () => {
  const rows: string[] = [];
  for (const host of ['memory', 'sync-rpc'] as const)
    for (const [name, run] of Object.entries(calls))
      for (const signal of [false, true]) {
        const owner = new MemoryFsSync();
        owner.writeFileSync('/a.txt', new TextEncoder().encode('abc'));
        const log: string[] = [];
        if (host === 'memory') setSyncMirror(counted(owner, log));
        else {
          const handlers = new Map<string, (p: unknown) => unknown>();
          installRuntimeJsFsHandlers(
            { register: (m: string, h: (p: unknown) => unknown) => handlers.set(m, h) } as never,
            () => owner,
          );
          installTestSyncRpcFs((method, payload) => {
            log.push(method);
            return (handlers.get(method) as (p: unknown) => unknown)(payload);
          });
        }
        await run(signal ? { signal: new AbortController().signal } : {});
        rows.push(`${host} ${name}${signal ? ' signal' : ''}: ${log.join(',')}`);
        resetSyncMirror();
      }
  expect(`${rows.join('\n')}\n`).toBe(MAIN);
});

const MAIN =
  'memory readFile: readFileBytesSync\nmemory readFile signal: readFileBytesSync\nmemory readFile missing: readFileBytesSync\nmemory readFile missing signal: readFileBytesSync\nmemory writeFile: writeFileSync\nmemory writeFile signal: writeFileSync\nmemory appendFile: statSync,readFileBytesSync,writeFileSync\nmemory appendFile signal: statSync,readFileBytesSync,writeFileSync\nmemory promises.readFile: readFileBytesSync\nmemory promises.readFile signal: readFileBytesSync\nmemory promises.readFile missing: readFileBytesSync\nmemory promises.readFile missing signal: readFileBytesSync\nmemory promises.writeFile: writeFileSync\nmemory promises.writeFile signal: writeFileSync\nmemory promises.appendFile: statSync,readFileBytesSync,writeFileSync\nmemory promises.appendFile signal: statSync,readFileBytesSync,writeFileSync\nsync-rpc readFile: fs.readFileHead\nsync-rpc readFile signal: fs.readFileHead\nsync-rpc readFile missing: fs.readFileHead\nsync-rpc readFile missing signal: fs.readFileHead\nsync-rpc writeFile: fs.writeChunk\nsync-rpc writeFile signal: fs.writeChunk\nsync-rpc appendFile: fs.stat,fs.readFileHead,fs.writeChunk\nsync-rpc appendFile signal: fs.stat,fs.readFileHead,fs.writeChunk\nsync-rpc promises.readFile: fs.readFileHead\nsync-rpc promises.readFile signal: fs.readFileHead\nsync-rpc promises.readFile missing: fs.readFileHead\nsync-rpc promises.readFile missing signal: fs.readFileHead\nsync-rpc promises.writeFile: fs.writeChunk\nsync-rpc promises.writeFile signal: fs.writeChunk\nsync-rpc promises.appendFile: fs.stat,fs.readFileHead,fs.writeChunk\nsync-rpc promises.appendFile signal: fs.stat,fs.readFileHead,fs.writeChunk\n';
