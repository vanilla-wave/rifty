import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSabRing } from '../src/ipc/sab-ring.ts';
import {
  KERNEL_ENTRY_BOOTSTRAP_KEY,
  KERNEL_PROCESS_SPEC_KEY,
  KERNEL_SYNC_CALL_KEY,
} from '../src/shared-globals.ts';
import {
  type WorkerInitMessage,
  type WorkerSpawnSpec,
  awaitWorkerTermination,
  installWorkerEntry,
  setKernelDrainHook,
  setKernelPreEntryHook,
} from '../src/worker-entry.ts';
import {
  type WorkerOutputState,
  createWorkerOutputState,
  workerOutputAttestation,
} from '../src/worker-stdio-drain.ts';

const KERNEL_SYNC_BINARY_CALL_KEY = '__riftyKernelSyncBinaryCall';
const ORIGINAL_DEFINE_PROPERTY = Object.defineProperty;

function fakePort(): MessagePort & {
  readonly close: ReturnType<typeof vi.fn>;
  readonly postMessage: ReturnType<typeof vi.fn>;
  /** `close` as created: the bootstrap wraps the control port's own (`watchWorkerControlClose`). */
  readonly closeSpy: ReturnType<typeof vi.fn>;
} {
  const close = vi.fn();
  return {
    close,
    closeSpy: close,
    postMessage: vi.fn(),
  } as unknown as MessagePort & {
    readonly close: ReturnType<typeof vi.fn>;
    readonly postMessage: ReturnType<typeof vi.fn>;
    readonly closeSpy: ReturnType<typeof vi.fn>;
  };
}

class DispatchableWorkerTarget {
  readonly postMessage = vi.fn();
  readonly nativeClose = vi.fn();
  close = this.nativeClose;
  private listener: EventListener | null = null;

  addEventListener(type: string, listener: EventListener): void {
    if (type === 'message') this.listener = listener;
  }

  removeEventListener(type: string, listener: EventListener): void {
    if (type === 'message' && this.listener === listener) this.listener = null;
  }

  async init(spec: WorkerSpawnSpec): Promise<void> {
    const listener = this.listener;
    if (listener === null) throw new Error('worker entry listener is not installed');
    const message: WorkerInitMessage = { type: 'init', spec };
    await listener(new MessageEvent('message', { data: message }));
  }
}

function makeSpec(invalidRing = false): {
  readonly spec: WorkerSpawnSpec;
  readonly ports: readonly ReturnType<typeof fakePort>[];
} {
  const ports = [fakePort(), fakePort(), fakePort(), fakePort()] as const;
  const { sab } = createSabRing({ payloadCapacity: 32 });
  return {
    spec: {
      entry: {
        kind: 'url',
        url: 'https://example.invalid/entry.js',
      },
      argv: [],
      env: {},
      cwd: '/',
      stdio: {
        stdout: ports[0],
        stderr: ports[1],
        stdin: ports[2],
        ipc: ports[3],
      },
      outputState: createWorkerOutputState(),
      syncRing: invalidRing ? new SharedArrayBuffer(64) : sab,
      payloadCapacity: 32,
      pid: 2,
      ppid: 1,
    },
    ports,
  };
}

function expectReaped(
  target: DispatchableWorkerTarget,
  ports: readonly ReturnType<typeof fakePort>[],
  outputState: WorkerOutputState,
  expectedOrderFrames: readonly unknown[] = [
    {
      kind: 'control:stdio-order',
      stream: 'stderr',
      order: 0,
      attestation: workerOutputAttestation(outputState),
    },
  ],
): void {
  expect(target.postMessage).toHaveBeenCalledWith({
    type: 'exit',
    code: 1,
    attestation: workerOutputAttestation(outputState),
  });
  // The control port's last frame: the finalizer's seal (#649).
  expect(ports[3]?.postMessage.mock.calls.map(([frame]) => frame)).toStrictEqual([
    ...expectedOrderFrames,
    { kind: 'control:sealed', attestation: workerOutputAttestation(outputState) },
  ]);
  expect(target.nativeClose).toHaveBeenCalledTimes(1);
  for (const port of ports) expect(port.closeSpy).toHaveBeenCalledTimes(1);
}

describe('worker-entry setup transaction', () => {
  beforeEach(() => {
    setKernelPreEntryHook(null);
    setKernelDrainHook(null);
    vi.stubGlobal('WorkerGlobalScope', class WorkerGlobalScope {});
    vi.stubGlobal('postMessage', vi.fn());
    Reflect.deleteProperty(globalThis, 'window');
  });

  afterEach(() => {
    setKernelPreEntryHook(null);
    setKernelDrainHook(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const key of [
      KERNEL_SYNC_CALL_KEY,
      KERNEL_SYNC_BINARY_CALL_KEY,
      KERNEL_PROCESS_SPEC_KEY,
      KERNEL_ENTRY_BOOTSTRAP_KEY,
    ]) {
      Reflect.deleteProperty(globalThis, key);
    }
  });

  it('finalizes every transferred port and the realm when SAB attach fails', async () => {
    const target = new DispatchableWorkerTarget();
    const { spec, ports } = makeSpec(true);
    installWorkerEntry(target as unknown as DedicatedWorkerGlobalScope);

    await target.init(spec);

    expectReaped(target, ports, spec.outputState);
  });

  it('reports and reaps a serve worker when asynchronous pre-entry readiness rejects', async () => {
    const target = new DispatchableWorkerTarget();
    const fixture = makeSpec();
    const spec: WorkerSpawnSpec = {
      ...fixture.spec,
      entry: { kind: 'source', code: 'void 0;', sourceUrl: '/entry.js' },
      serve: true,
    };
    const fault = new Error('async pre-entry readiness failed');
    setKernelPreEntryHook(() => Promise.reject(fault));
    installWorkerEntry(target as unknown as DedicatedWorkerGlobalScope);

    await target.init(spec);

    expectReaped(target, fixture.ports.slice(0, 4), spec.outputState);
    const stderr = fixture.ports[1]?.postMessage.mock.calls[0]?.[0] as Uint8Array;
    expect(new TextDecoder().decode(stderr)).toContain(fault.message);
  });

  // #657 known limit: the seal and the exit message were posted through whatever `postMessage` the
  // realm held at the end, so a guest that replaced it read the attestation or dropped the seal.
  it("posts the seal and the exit through the bootstrap's postMessage, not a guest's later one", async () => {
    const target = new DispatchableWorkerTarget();
    const { spec, ports } = makeSpec();
    const control = ports[3];
    if (control === undefined) throw new Error('expected the control port');
    const bootstrapExitPost = target.postMessage;
    const bootstrapControlPost = control.postMessage;
    const guestPosts: unknown[] = [];
    setKernelPreEntryHook(() => {
      Object.assign(target, { postMessage: (m: unknown) => guestPosts.push(m) });
      Object.assign(control, { postMessage: (m: unknown) => guestPosts.push(m) });
      throw new Error('guest replaced postMessage');
    });
    installWorkerEntry(target as unknown as DedicatedWorkerGlobalScope);

    await target.init(spec);

    expect(guestPosts).toEqual([]);
    const attestation = workerOutputAttestation(spec.outputState);
    expect(bootstrapExitPost).toHaveBeenCalledWith({ type: 'exit', code: 1, attestation });
    expect(bootstrapControlPost.mock.calls.at(-1)?.[0]).toEqual({
      kind: 'control:sealed',
      attestation,
    });
  });

  it('publishes only the exact public process spec before guest entry', async () => {
    const target = new DispatchableWorkerTarget();
    const { spec, ports } = makeSpec();
    let published: unknown;
    setKernelPreEntryHook(() => {
      published = Reflect.get(globalThis, KERNEL_PROCESS_SPEC_KEY);
      const publishedStdio = (
        published as {
          readonly stdio?: {
            readonly stdout?: { write(bytes: Uint8Array): void };
            readonly stderr?: { write(bytes: Uint8Array): void };
          };
        }
      ).stdio;
      publishedStdio?.stdout?.write(new TextEncoder().encode('public-out'));
      publishedStdio?.stderr?.write(new TextEncoder().encode('public-err'));
      throw new Error('stop after process-spec inspection');
    });
    installWorkerEntry(target as unknown as DedicatedWorkerGlobalScope);

    await target.init(spec);

    if (typeof published !== 'object' || published === null) {
      throw new Error('Expected production worker entry to publish a process spec');
    }
    const record = published as Record<PropertyKey, unknown>;
    expect(Reflect.ownKeys(record).sort()).toEqual([
      'argv',
      'awaitTermination',
      'cwd',
      'env',
      'pid',
      'ppid',
      'sealOutput',
      'stdio',
    ]);
    // Node's `exit()` blocks on it; it holds no output capability (checked below with the rest).
    expect(record.awaitTermination).toBe(awaitWorkerTermination);
    // Node's `exit()` ends the child's own output with it: a closure, no state or attestation.
    expect(typeof record.sealOutput).toBe('function');
    expect(Object.keys(record.sealOutput as object)).toEqual([]);
    expect(Object.values(record).some((value) => value instanceof SharedArrayBuffer)).toBe(false);
    expect(Object.hasOwn(record, 'outputState')).toBe(false);
    const stdio = record.stdio;
    if (typeof stdio !== 'object' || stdio === null) {
      throw new Error('Expected the public process spec to carry stdio');
    }
    expect(Reflect.ownKeys(stdio).sort()).toEqual(['ipc', 'stderr', 'stdin', 'stdout']);
    const attestation = workerOutputAttestation(spec.outputState);
    const exposesOutputCapability = (value: unknown, seen = new Set<object>()): boolean => {
      if (
        value === spec.outputState ||
        value === attestation ||
        value instanceof SharedArrayBuffer
      ) {
        return true;
      }
      if (
        value === null ||
        (typeof value !== 'object' && typeof value !== 'function') ||
        seen.has(value)
      ) {
        return false;
      }
      seen.add(value);
      return Reflect.ownKeys(value).some((key) =>
        exposesOutputCapability(Reflect.get(value, key), seen),
      );
    };
    const stdioRecord = stdio as Record<PropertyKey, unknown>;
    for (const stream of ['stdout', 'stderr'] as const) {
      const writer = stdioRecord[stream];
      if (typeof writer !== 'object' || writer === null) {
        throw new Error(`Expected the public ${stream} writer capability`);
      }
      expect(Reflect.ownKeys(writer)).toEqual(['write']);
      expect(typeof Reflect.get(writer, 'write')).toBe('function');
      expect(exposesOutputCapability(writer)).toBe(false);
    }
    expect(
      ports[0]?.postMessage.mock.calls.map(([frame]) =>
        new TextDecoder().decode(frame as Uint8Array),
      ),
    ).toEqual(['public-out']);
    const stderrFrames = ports[1]?.postMessage.mock.calls.map(([frame]) =>
      new TextDecoder().decode(frame as Uint8Array),
    );
    expect(stderrFrames?.[0]).toBe('public-err');
    expect(stderrFrames?.[1]).toContain('stop after process-spec inspection');
    expectReaped(target, ports, spec.outputState, [
      {
        kind: 'control:stdio-order',
        stream: 'stdout',
        order: 0,
        attestation,
      },
      {
        kind: 'control:stdio-order',
        stream: 'stderr',
        order: 1,
        attestation,
      },
      {
        kind: 'control:stdio-order',
        stream: 'stderr',
        order: 2,
        attestation,
      },
    ]);
  });

  it.each([
    KERNEL_SYNC_CALL_KEY,
    KERNEL_SYNC_BINARY_CALL_KEY,
    KERNEL_PROCESS_SPEC_KEY,
    KERNEL_ENTRY_BOOTSTRAP_KEY,
  ])(
    'finalizes every transferred port and the realm when %s publication fails',
    async (faultKey) => {
      const target = new DispatchableWorkerTarget();
      const { spec, ports } = makeSpec();
      const fault = new Error(`${faultKey}-failed`);
      vi.spyOn(Object, 'defineProperty').mockImplementation((object, key, descriptor) => {
        if (object === globalThis && key === faultKey) throw fault;
        return ORIGINAL_DEFINE_PROPERTY(object, key, descriptor);
      });
      installWorkerEntry(target as unknown as DedicatedWorkerGlobalScope);

      await target.init(spec);

      expectReaped(target, ports, spec.outputState);
      const stderr = ports[1]?.postMessage.mock.calls[0]?.[0] as Uint8Array;
      expect(new TextDecoder().decode(stderr)).toContain(fault.message);
    },
  );
});
