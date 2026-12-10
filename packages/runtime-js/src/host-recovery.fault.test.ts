import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnToolchainRuntime } from './host.ts';
import {
  SANDBOX_TOOLCHAIN_PROTOCOL,
  type ToolchainActivationState,
  type ToolchainHostMessage,
  type ToolchainWorkerMessage,
} from './protocol.ts';

// Only the unavailable browser Worker boundary is replaced; the host is real.
class Peer {
  static latest: Peer;
  readonly sent: ToolchainHostMessage[] = [];
  terminated = false;
  private receive?: (event: MessageEvent<ToolchainWorkerMessage>) => void;
  constructor() {
    Peer.latest = this;
  }
  addEventListener(type: string, listener: (event: MessageEvent<ToolchainWorkerMessage>) => void) {
    if (type === 'message') this.receive = listener;
  }
  postMessage(message: ToolchainHostMessage) {
    this.sent.push(structuredClone(message));
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: ToolchainWorkerMessage) {
    this.receive?.({ data } as MessageEvent<ToolchainWorkerMessage>);
  }
  finishRestore() {
    const message = this.sent.at(-1);
    if (message?.type !== 'toolchain' || message.request.op !== 'restore') {
      throw new Error('Expected restore request');
    }
    this.emit({ type: 'toolchain-result', result: { id: message.request.id, ok: true } });
    return message.request.input;
  }
}

function activation(vfsBackend: 'opfs' | 'memory'): ToolchainActivationState {
  return {
    cwd: '/dev',
    bindings: [],
    vfsBackend,
    files: [
      { path: '/dev/package.json', data: new Uint8Array([1, 2]) },
      { path: '/outside.bin', data: new Uint8Array(1024).fill(7) },
    ],
  };
}

async function boot(backend: 'opfs' | 'memory') {
  vi.stubGlobal('Worker', Peer);
  const runtime = spawnToolchainRuntime({ workerUrl: '/toolchain.js' });
  const peer = Peer.latest;
  peer.emit({ type: 'ready' });
  peer.emit({ type: 'toolchain-ready', protocol: SANDBOX_TOOLCHAIN_PROTOCOL, vfsBackend: backend });
  await runtime.toolchainReady;
  return { runtime, peer };
}

async function restore(
  runtime: ReturnType<typeof spawnToolchainRuntime>,
  peer: Peer,
  state: ToolchainActivationState,
) {
  const restoring = runtime.restoreToolchainState(state);
  await Promise.resolve();
  const sent = peer.finishRestore();
  await restoring;
  return sent;
}

function writeId(peer: Peer): number {
  const message = peer.sent.at(-1);
  if (message?.type !== 'fs' || message.request.op !== 'writeFile')
    throw new Error('Expected write');
  return message.request.id;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('no-COI recovery ownership', () => {
  it('copies only the written bytes after acknowledgement', async () => {
    const { runtime, peer } = await boot('memory');
    await restore(runtime, peer, activation('memory'));
    const NativeBytes = Uint8Array;
    let copied = 0;
    vi.stubGlobal(
      'Uint8Array',
      new Proxy(NativeBytes, {
        construct(target, args) {
          if (args[0] instanceof NativeBytes) copied += args[0].byteLength;
          else if (typeof args[0] === 'number') copied += args[0];
          return Reflect.construct(target, args);
        },
      }),
    );
    const nativeSlice = NativeBytes.prototype.slice;
    vi.spyOn(NativeBytes.prototype, 'slice').mockImplementation(function (
      this: Uint8Array,
      start,
      end,
    ) {
      const result = nativeSlice.call(this, start, end);
      copied += result.byteLength;
      return result;
    });
    const data = NativeBytes.of(8, 9, 10);
    const writing = runtime.fs.writeFile('/dev/package.json', data);
    peer.emit({ type: 'fs-result', result: { id: writeId(peer), ok: true } });
    await writing;
    expect(copied).toBe(data.byteLength);
    expect(runtime.snapshotToolchainState()?.files[0]?.data).toEqual(data);
    runtime.dispose();
  });

  it('omits page recovery copies on acknowledged OPFS writes', async () => {
    const { runtime, peer } = await boot('opfs');
    await restore(runtime, peer, { cwd: '/dev', bindings: [], vfsBackend: 'opfs', files: [] });
    const NativeBytes = Uint8Array;
    let copied = 0;
    vi.stubGlobal(
      'Uint8Array',
      new Proxy(NativeBytes, {
        construct(target, args) {
          if (args[0] instanceof NativeBytes) copied += args[0].byteLength;
          else if (typeof args[0] === 'number') copied += args[0];
          return Reflect.construct(target, args);
        },
      }),
    );
    const nativeSlice = NativeBytes.prototype.slice;
    vi.spyOn(NativeBytes.prototype, 'slice').mockImplementation(function (
      this: Uint8Array,
      start,
      end,
    ) {
      const result = nativeSlice.call(this, start, end);
      copied += result.byteLength;
      return result;
    });
    const writingText = runtime.fs.writeFile('/dev/package.json', 'hello-opfs');
    peer.emit({ type: 'fs-result', result: { id: writeId(peer), ok: true } });
    await writingText;
    expect(copied).toBe(0);
    expect(runtime.snapshotToolchainState()?.files).toEqual([]);
    const writingBytes = runtime.fs.writeFile('/dev/data.bin', NativeBytes.of(8, 9, 10));
    peer.emit({ type: 'fs-result', result: { id: writeId(peer), ok: true } });
    await writingBytes;
    expect(runtime.snapshotToolchainState()?.files).toEqual([]);
    runtime.dispose();
  });

  it.each([
    ['opfs', 'opfs', false, false],
    ['memory', 'opfs', true, false],
    ['memory', 'memory', true, true],
  ] as const)(
    'restores %s to %s with correct wire bytes and retained file policy',
    async (source, target, carriesFiles, retainsFiles) => {
      const state = source === 'opfs' ? { ...activation('opfs'), files: [] } : activation(source);
      const { runtime, peer } = await boot(target);
      const sent = await restore(runtime, peer, state);
      expect(sent.files).toEqual(carriesFiles ? state.files : []);
      expect(runtime.snapshotToolchainState()).toEqual({
        ...state,
        vfsBackend: target,
        files: retainsFiles ? state.files : [],
      });
      if (target === 'memory') {
        const replacement = await boot('memory');
        const retained = runtime.snapshotToolchainState();
        if (!retained) throw new Error('Lost activation');
        const recovered = await restore(replacement.runtime, replacement.peer, retained);
        expect(recovered.files).toEqual(state.files);
        replacement.runtime.dispose();
      }
      runtime.dispose();
    },
  );

  it('fails loudly, terminates the worker, and emits an error exit on OPFS-to-memory flip', async () => {
    const { runtime, peer } = await boot('memory');
    const events: unknown[] = [];
    runtime.on((event) => events.push(event));
    const state: ToolchainActivationState = {
      cwd: '/dev',
      bindings: [],
      vfsBackend: 'opfs',
      files: [],
    };
    await expect(runtime.restoreToolchainState(state)).rejects.toMatchObject({
      name: 'SandboxRecoveryUnavailableError',
      code: 'ERR_OPFS_RECOVERY_UNAVAILABLE',
      message: expect.stringContaining('recovery requires OPFS; re-install'),
    });
    expect(peer.terminated).toBe(true);
    expect(peer.sent).toEqual([]);
    expect(events).toEqual([{ type: 'exit', reason: 'error' }]);
    runtime.dispose();
  });

  it('uses the current owner backend after successive memory-to-OPFS-to-OPFS restores', async () => {
    const current = await boot('opfs');
    await restore(current.runtime, current.peer, activation('memory'));
    const bytes = new Uint8Array([9]);
    const writing = current.runtime.fs.writeFile('/dev/package.json', bytes);
    current.peer.emit({ type: 'fs-result', result: { id: writeId(current.peer), ok: true } });
    await writing;
    const state = current.runtime.snapshotToolchainState();
    if (!state) throw new Error('Lost activation');
    expect(state.vfsBackend).toBe('opfs');
    expect(state.files).toEqual([]);
    const next = await boot('opfs');
    const sent = await restore(next.runtime, next.peer, state);
    expect(sent.files).toEqual([]);
    expect(next.runtime.snapshotToolchainState()?.vfsBackend).toBe('opfs');
    expect(next.runtime.snapshotToolchainState()?.files).toEqual([]);
    current.runtime.dispose();
    next.runtime.dispose();
  });

  it('keeps ordered acknowledged writes and detaches snapshots and pending input', async () => {
    const { runtime, peer } = await boot('memory');
    const state = activation('memory');
    await restore(runtime, peer, state);
    state.files[0]?.data.fill(99);
    const before = runtime.snapshotToolchainState();
    before?.files[0]?.data.fill(88);
    const firstData = new Uint8Array([3]);
    const first = runtime.fs.writeFile('/dev/package.json', firstData);
    const firstId = writeId(peer);
    firstData.fill(77);
    const second = runtime.fs.writeFile('/dev/package.json', new Uint8Array([4]));
    const secondId = writeId(peer);
    expect(runtime.snapshotToolchainState()?.files[0]?.data).toEqual(new Uint8Array([1, 2]));
    peer.emit({ type: 'fs-result', result: { id: firstId, ok: true } });
    await first;
    const between = runtime.snapshotToolchainState();
    expect(between?.files[0]?.data).toEqual(new Uint8Array([3]));
    peer.emit({ type: 'fs-result', result: { id: secondId, ok: true } });
    await second;
    expect(runtime.snapshotToolchainState()?.files[0]?.data).toEqual(new Uint8Array([4]));
    expect(between?.files[0]?.data).toEqual(new Uint8Array([3]));
    runtime.dispose();
  });

  it.each(['reject', 'death'] as const)(
    'retains acknowledged recovery after write %s',
    async (fault) => {
      const { runtime, peer } = await boot('memory');
      const state = activation('memory');
      await restore(runtime, peer, state);
      const writing = runtime.fs.writeFile('/dev/package.json', 'lost');
      const rejected = expect(writing).rejects.toBeInstanceOf(Error);
      if (fault === 'death') runtime.dispose();
      else
        peer.emit({
          type: 'fs-result',
          result: {
            id: writeId(peer),
            ok: false,
            error: { name: 'Error', message: 'quota', code: 'ENOSPC' },
          },
        });
      await rejected;
      expect(runtime.snapshotToolchainState()).toEqual(state);
      runtime.dispose();
    },
  );
});
