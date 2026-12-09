/**
 * ADR-0576 correction 2026-12-09: an fd write from a realm over the sync bridge sends its bytes, not the
 * file's — pieces of at most `FS_RPC_CHUNK`, each one positional store call at the owner. Another realm
 * reading mid-write sees the old length or a written prefix, never bytes not written; a failed piece
 * leaves the prefix before it. `fs.fsync` answers with the owner store's durability (EIO from a drain
 * that failed).
 */
import { SabRing, SyncRpcDispatcher, createSabRing, decodeReply } from '@riftydev/kernel';
import { type FsSync, OpfsFsSync } from '@riftydev/vfs';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installRuntimeJsFsHandlers } from './fs-handlers.ts';
import { FS_METHODS, FS_RPC_CHUNK, encodeFsPathRequest } from './fs-rpc-protocol.ts';
import { SyncRpcFsSync } from './sync-rpc-fs.ts';

type Handler = (payload: unknown) => unknown;
interface Registered {
  readonly handler: Handler;
  readonly decode?: (payload: Uint8Array) => unknown;
}

/** The owner's real handlers, called in-thread with the real request codecs; every request's size counted. */
function loopback(owner: FsSync, between: (method: string) => void = () => {}) {
  const handlers = new Map<string, Registered>();
  installRuntimeJsFsHandlers(
    {
      register: (
        method: string,
        handler: Handler,
        options?: { decodeBinaryRequest?: (p: Uint8Array) => unknown },
      ) => handlers.set(method, { handler, decode: options?.decodeBinaryRequest }),
    } as never,
    () => owner,
  );
  const sent: Array<{ method: string; bytes: number }> = [];
  const run = (method: string, payload: unknown): unknown => {
    const { handler } = handlers.get(method) as Registered;
    const value = handler(payload);
    between(method);
    return value;
  };
  const remote = new SyncRpcFsSync(
    (method, payload) => {
      sent.push({ method, bytes: JSON.stringify(payload).length });
      return run(method, payload);
    },
    (method, payload) => {
      sent.push({ method, bytes: payload.byteLength });
      const { decode } = handlers.get(method) as Registered;
      return run(method, decode ? decode(payload) : payload);
    },
  );
  return { remote, sent };
}

const pattern = (size: number, salt = 0): Uint8Array =>
  Uint8Array.from({ length: size }, (_, i) => (i * 7 + salt) % 251);

describe('SyncRpcFsSync.writeFileRangeSync: the bytes written cross, not the file', () => {
  it('245 writes of 9563 bytes send 245 requests of their bytes; the owner reads nothing', () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/f', new Uint8Array(0));
    const read = vi.spyOn(owner, 'readFileBytesSync');
    const whole = vi.spyOn(owner, 'writeFileSync');
    const { remote, sent } = loopback(owner);
    const chunk = pattern(9563);
    for (let i = 0; i < 245; i++) remote.writeFileRangeSync('/f', chunk, i * 9563);
    expect(sent.map((s) => s.method)).toEqual(Array(245).fill(FS_METHODS.writeRange));
    // f64 position + u32 path length + path + data: the payload, plus 14 bytes a request.
    expect(sent.reduce((n, s) => n + s.bytes, 0)).toBe(245 * (9563 + 14));
    expect([read.mock.calls.length, whole.mock.calls.length]).toEqual([0, 0]);
    expect(owner.statSync('/f').size).toBe(245 * 9563);
  });

  it('one byte into a 32 MiB file sends one byte', () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/big', new Uint8Array(32 << 20));
    const { remote, sent } = loopback(owner);
    expect(remote.writeFileRangeSync('/big', new Uint8Array([1]), 1 << 20)).toBe((1 << 20) + 1);
    expect(sent).toEqual([{ method: FS_METHODS.writeRange, bytes: 1 + 8 + 4 + 4 }]);
  });

  it('a write past one exchange goes in pieces; a reader between them sees the old length or a prefix', () => {
    const owner = new MemoryFsSync();
    const old = pattern(10, 3);
    owner.writeFileSync('/f', old);
    const data = pattern(2 * FS_RPC_CHUNK + 5);
    const seen: Uint8Array[] = [];
    const { remote, sent } = loopback(owner, () =>
      seen.push(owner.readFileBytesSync('/f').slice()),
    );
    expect(remote.writeFileRangeSync('/f', data, 4)).toBe(4 + data.length);
    expect(sent.map((s) => s.bytes - 14)).toEqual([FS_RPC_CHUNK, FS_RPC_CHUNK, 5]);
    for (const view of seen) {
      const written = view.length - 4;
      expect(Array.from(view.subarray(0, 4))).toEqual(Array.from(old.subarray(0, 4)));
      expect(Array.from(view.subarray(4))).toEqual(Array.from(data.subarray(0, written)));
    }
    expect(seen.map((v) => v.length)).toEqual([
      4 + FS_RPC_CHUNK,
      4 + 2 * FS_RPC_CHUNK,
      4 + data.length,
    ]);
  });

  it("an append past one exchange from two realms: each piece appends, the other's bytes survive", () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/log', new Uint8Array(0));
    const other = pattern(100, 5);
    let pieces = 0;
    const { remote } = loopback(owner, () => {
      // Another realm appends between this write's first and second pieces.
      if (++pieces === 1) owner.writeFileRangeSync('/log', other, null);
    });
    const data = pattern(FS_RPC_CHUNK + 9);
    const end = remote.writeFileRangeSync('/log', data, null);
    const got = owner.readFileBytesSync('/log');
    expect([end, got.length]).toEqual([data.length + 100, data.length + 100]);
    expect(Array.from(got.subarray(0, FS_RPC_CHUNK))).toEqual(
      Array.from(data.subarray(0, FS_RPC_CHUNK)),
    );
    expect(Array.from(got.subarray(FS_RPC_CHUNK, FS_RPC_CHUNK + 100))).toEqual(Array.from(other));
    expect(Array.from(got.subarray(FS_RPC_CHUNK + 100))).toEqual(
      Array.from(data.subarray(FS_RPC_CHUNK)),
    );
  });

  it('writeFileSync past one exchange: the owner appends each later piece, reading nothing', () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/f', pattern(99, 1));
    const read = vi.spyOn(owner, 'readFileBytesSync');
    const range = vi.spyOn(owner, 'writeFileRangeSync');
    const { remote, sent } = loopback(owner);
    const data = pattern(3 * FS_RPC_CHUNK + 7);
    remote.writeFileSync('/f', data);
    expect(sent.map((s) => s.method)).toEqual(Array(4).fill(FS_METHODS.writeChunk));
    expect(read).not.toHaveBeenCalled();
    expect(range.mock.calls.map((c) => [c[1].byteLength, c[2]])).toEqual([
      [FS_RPC_CHUNK, null],
      [FS_RPC_CHUNK, null],
      [7, null],
    ]);
    expect(Array.from(owner.readFileBytesSync('/f'))).toEqual(Array.from(data));
  });

  it('a piece that fails reports its error; the file holds the pieces before it, nothing after', () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/f', new Uint8Array(0));
    let pieces = 0;
    const { remote } = loopback(owner, () => {
      pieces++;
      // The file is removed after the first piece: the second has no file to write.
      if (pieces === 1) owner.rmSync('/f', {});
    });
    const data = pattern(FS_RPC_CHUNK + 9);
    expect(() => remote.writeFileRangeSync('/f', data, null)).toThrow(/ENOENT/);
    expect(owner.statSyncOrNull('/f')).toBeNull();
  });
});

/** One exchange over the real dispatcher and SAB ring (the async owner handler answers when it settles). */
async function exchange(owner: FsSync, method: string, payload: Uint8Array) {
  const dispatcher = new SyncRpcDispatcher({ pollIntervalMs: 60_000 });
  installRuntimeJsFsHandlers(dispatcher, () => owner);
  const { sab, ring } = createSabRing({ payloadCapacity: 512 });
  const caller = SabRing.attach(sab, 512);
  dispatcher.attach(ring);
  const methodBytes = new TextEncoder().encode(method);
  const frame = new Uint8Array(3 + methodBytes.length + payload.length);
  frame[0] = 0x01;
  new DataView(frame.buffer).setUint16(1, methodBytes.length, true);
  frame.set(methodBytes, 3);
  frame.set(payload, 3 + methodBytes.length);
  caller.writeRequest(frame);
  dispatcher.pumpOnce(ring);
  const reply = decodeReply(await caller.waitReplyAsync(5_000));
  dispatcher.detachAll();
  return reply;
}

/** An OPFS root with no native handle (the paired surface does the writes). */
function failingDisk(): FileSystemDirectoryHandle {
  const refuse = () => Promise.reject(new DOMException('disk refused', 'InvalidStateError'));
  return {
    kind: 'directory',
    name: '',
    isSameEntry: () => Promise.resolve(false),
    getFileHandle: refuse,
    getDirectoryHandle: refuse,
    removeEntry: refuse,
    resolve: () => Promise.resolve([]),
    entries: () => {
      throw new Error('disk refused');
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('fs.fsync over the bridge', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a memory owner answers at once', async () => {
    const owner = new MemoryFsSync();
    owner.writeFileSync('/f', new Uint8Array([1]));
    expect(await exchange(owner, FS_METHODS.fsync, encodeFsPathRequest('/f'))).toEqual({
      ok: true,
      value: null,
    });
  });

  it('an OPFS owner whose drain failed for the file answers EIO, not success', async () => {
    vi.spyOn(OpfsFsSync, 'isSupported').mockReturnValue(true);
    const refuse = () => Promise.reject(new DOMException('quota', 'QuotaExceededError'));
    const owner = new OpfsFsSync(failingDisk(), {
      readFile: refuse,
      writeFile: refuse,
      rm: refuse,
    });
    owner.writeFileSync('/f', new Uint8Array([1]));
    owner.writeFileRangeSync('/f', new Uint8Array([2]), null);
    const reply = await exchange(owner, FS_METHODS.fsync, encodeFsPathRequest('/f'));
    expect(reply.ok).toBe(false);
    expect(JSON.stringify(reply)).toContain('EIO');
  });
});
