import { spawnSync } from 'node:child_process';
import { execPath } from 'node:process';
import { NotImplementedError } from '@riftydev/io';
import { type KernelProcessSpec, markRealmExiting } from '@riftydev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import {
  awaitDrain,
  handleRealmUncaughtError,
  handleRealmUnhandledRejection,
  installUnhandledErrorTrap,
  resetKeepalive,
  takeUnhandledRejection,
} from '../internal/event-loop-keepalive.ts';
import { installNodeProcessShim } from '../ipc/install-process.ts';
import { setActiveNodeProcessBootstrap } from './process-bootstrap-identity.ts';
import {
  dispatchUncaughtException,
  dispatchUnhandledRejection,
  exitNodeProcessNaturally,
  forgetNodeProcessFatal,
} from './process-lifecycle-events.ts';
import { NodeProcess, resetNodeProcessExit } from './process.ts';
import { setTimeout as riftySetTimeout } from './timers.ts';

// ADR-0445 fault rows (observable-order): `exit()` re-entered from an `'exit'`
// listener, or called again by a timer that listener scheduled (vitest's
// onExit `setTimeout(() => process.exit(), 1)`), never re-emits `'exit'` and
// never sends the kernel a second, different exit request.

const originalProcess = (globalThis as { process?: unknown }).process;

afterEach(() => {
  resetKeepalive();
  Object.defineProperty(globalThis, 'process', {
    value: originalProcess,
    writable: true,
    configurable: true,
  });
});

function processWithControl(
  awaitTermination?: () => never,
  sealOutput?: () => void,
): {
  readonly process: ReturnType<typeof installNodeProcessShim>;
  readonly frames: unknown[];
  readonly stderr: string[];
} {
  const ipc = new MessageChannel();
  const frames: unknown[] = [];
  const stderr: string[] = [];
  ipc.port2.onmessage = (event) => frames.push(event.data);
  ipc.port2.start();
  const spec: KernelProcessSpec = {
    pid: 2,
    ppid: 1,
    argv: ['node', '/entry.js'],
    env: {},
    cwd: '/workspace',
    stdio: {
      stdout: { write: () => {} },
      stderr: {
        write: (bytes: Uint8Array) => {
          stderr.push(new TextDecoder().decode(bytes));
        },
      },
      stdin: new MessageChannel().port1,
      ipc: ipc.port1,
    },
    ...(awaitTermination === undefined ? {} : { awaitTermination }),
    ...(sealOutput === undefined ? {} : { sealOutput }),
  };
  return { process: installNodeProcessShim(spec), frames, stderr };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
const exitSignal = (exitCode: number) =>
  expect.objectContaining({ code: 'RIFTY_PROCESS_EXIT', exitCode });

describe('process.exit re-entry (ADR-0445)', () => {
  it.each(['throw', 'rejection'])(
    'a queued %s cannot report through a sealed explicit exit',
    (route) => {
      let seals = 0;
      const { process } = processWithControl(undefined, () => {
        seals++;
      });
      const seen: unknown[] = [];
      process.on('uncaughtExceptionMonitor', (error: unknown) => seen.push(error));
      expect(() => process.exit(3)).toThrow(exitSignal(3));
      expect(() => process.exit(4)).toThrow(exitSignal(4));
      const late = new Error('late');
      const canceled =
        route === 'throw'
          ? handleRealmUncaughtError(late)
          : handleRealmUnhandledRejection(late, Promise.resolve());
      expect(canceled).toBe(true);
      expect(seen).toEqual([]);
      expect(seals).toBe(1);
      expect(process.exitCode).toBe(4);
    },
  );

  for (const end of [
    'natural',
    'listener threw',
    'reallyExit overridden',
    'before exit',
  ] as const) {
    it.each(['throw', 'rejection'])(
      `delivers a %s with no committed explicit end: ${end}`,
      (route) => {
        let seals = 0;
        const { process } = processWithControl(undefined, () => {
          seals++;
        });
        if (end === 'natural')
          expect(() => exitNodeProcessNaturally(process)).toThrow(exitSignal(0));
        if (end === 'listener threw') {
          process.once('exit', () => {
            throw new Error('called off');
          });
          expect(() => process.exit(3)).toThrow('called off');
        }
        if (end === 'reallyExit overridden') {
          Object.defineProperty(process, 'reallyExit', { value: () => {} });
          process.exit(3);
        }
        const late = new Error('late');
        const report =
          route === 'throw'
            ? dispatchUncaughtException(late, 'uncaughtException')
            : dispatchUnhandledRejection(late, Promise.resolve());
        expect(report).toEqual({ kind: 'unhandled', error: late });
        expect(seals).toBe(0);
        if (end === 'before exit') {
          expect(() => process.exit(3)).toThrow(exitSignal(3));
          expect(seals).toBe(1);
        }
      },
    );
  }

  it('a later exit() after the first terminal neither re-emits exit nor re-requests exit', async () => {
    const { process, frames } = processWithControl();
    const seen: unknown[] = [];
    process.on('exit', (code: unknown) => seen.push(code));

    expect(() => process.exit(3)).toThrow(exitSignal(3));
    expect(() => process.exit(9)).toThrow();
    await tick();

    expect(seen).toEqual([3]);
    expect(frames).toEqual([{ kind: 'control:self-exit', code: 3 }]);
  });

  it('exit() inside an exit listener runs the listeners once and requests only its code', async () => {
    const { process, frames } = processWithControl();
    const seen: unknown[] = [];
    process.on('exit', (code: unknown) => {
      seen.push(code);
      process.exit(2);
    });
    process.on('exit', (code: unknown) => seen.push(`second:${String(code)}`));

    expect(() => process.exit(1)).toThrow(exitSignal(2));
    await tick();

    expect(seen).toEqual([1]);
    expect(frames).toEqual([{ kind: 'control:self-exit', code: 2 }]);
  });
});

// ADR-0445 fault row (observable-order): Node dies inside its fatal handler, so a
// no-listener rejection's status 1 is final at once — a later task's exit(0)
// (reviewer probe: `setTimeout(() => process.exit(0), 1)`) never overrides it.
// ADR-0548 Correction 2026-12-09: Workers ended while the realm's process exits go with the realm.
describe('realm exit mark (ADR-0548)', () => {
  // Realm-wide (every kernel copy of the realm reads it): the kernel's own key.
  const realmExiting = (): boolean | undefined =>
    (
      (globalThis as Record<string, unknown>).__riftyRealmExit__ as
        | { exiting(): boolean }
        | undefined
    )?.exiting();
  afterEach(() => markRealmExiting(false));
  const park = (): never => {
    throw new Error('parked');
  };

  it("is set for the 'exit' listeners and called off when one throws", () => {
    const { process } = processWithControl(park);
    const seen: unknown[] = [];
    process.once('exit', () => {
      seen.push(realmExiting());
      throw new Error('called off');
    });

    expect(() => process.exit(3)).toThrow('called off');
    expect(seen).toEqual([true]);
    expect(realmExiting()).toBe(false);
    expect(() => process.exit(3)).toThrow();
    expect(realmExiting()).toBe(true);
  });

  it('is never set by a process its realm outlives (no awaitTermination)', () => {
    markRealmExiting(false);
    const { process } = processWithControl();
    const seen: unknown[] = [];
    process.once('exit', () => seen.push(realmExiting()));

    expect(() => process.exit(3)).toThrow(exitSignal(3));
    expect(seen).toEqual([false]);
  });
});

describe('fatal unhandled rejection (ADR-0445)', () => {
  it('an async explicit exit retains status without reporting an internal exit error', async () => {
    const native = spawnSync(execPath, ['-e', 'Promise.resolve().then(() => process.exit(1));'], {
      encoding: 'utf8',
    });
    expect(native.status).toBe(1);
    expect(native.stderr).toBe('');
    const { process, frames, stderr } = processWithControl();
    const pending = Promise.resolve().then(() => process.exit(1));
    const signal: unknown = await pending.catch((error: unknown) => error);
    const canceled = handleRealmUnhandledRejection(signal, pending);
    await tick();
    expect(frames).toEqual([{ kind: 'control:self-exit', code: native.status }]);
    expect(stderr.join('')).toBe(native.stderr);
    expect(canceled).toBe(true);
    await expect(awaitDrain()).rejects.toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 1 });
  });

  it('prints and requests status 1 at the trap; a later exit(0) requests nothing', async () => {
    const { process, frames, stderr } = processWithControl();
    const seen: unknown[] = [];
    process.on('exit', (code: unknown) => seen.push(code));
    const reason = new Error('V1');
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    const canceled = handleRealmUnhandledRejection(reason, promise);
    expect(() => process.exit(0)).toThrow();
    await tick();

    expect(frames).toEqual([{ kind: 'control:self-exit', code: 1 }]);
    expect(seen).toEqual([1]);
    expect(stderr.join('')).toContain('Error: V1');
    expect(canceled).toBe(true);
    await expect(awaitDrain()).rejects.toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 1 });
  });

  // Node v24.16.0 (evidence §F): exit(2) in the fatal 'exit' listener → status 2,
  // no stderr; exit(0) before the rejection is seen → status 0, no stderr.
  it('an exit() inside the fatal exit listener owns the status and nothing prints', async () => {
    const { process, frames, stderr } = processWithControl();
    process.on('exit', () => process.exit(2));
    const reason = new Error('V7');
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    handleRealmUnhandledRejection(reason, promise);
    await tick();

    expect(frames).toEqual([{ kind: 'control:self-exit', code: 2 }]);
    expect(stderr).toEqual([]);
    await expect(awaitDrain()).rejects.toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 2 });
  });

  // An in-process host (no-COI runBin) projects a declared gap from the fatal
  // failure; the recorded exit signal must still name it. A guest-owned exit
  // names nothing.
  it('the recorded fatal exit signal keeps the error it terminated for', async () => {
    processWithControl();
    const gap = new NotImplementedError('toolchain.threaded-wasm');
    const reason = new Error('WASI binding not found', { cause: gap });
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    handleRealmUnhandledRejection(reason, promise);

    const signal = await awaitDrain().then(
      () => null,
      (error: unknown) => error,
    );
    expect(signal).toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 1 });
    expect((signal as Error).cause).toBe(reason);
  });

  it('a throwing uncaughtException listener exit keeps the listener error', () => {
    const { process } = processWithControl();
    const thrown = new NotImplementedError('child_process.execSync');
    process.on('uncaughtException', () => {
      throw thrown;
    });

    const outcome = dispatchUncaughtException(new Error('entry'), 'uncaughtException');

    expect(outcome).toMatchObject({
      kind: 'exited',
      signal: { code: 'RIFTY_PROCESS_EXIT', exitCode: 7 },
    });
    expect(outcome.kind === 'exited' && outcome.signal.cause).toBe(thrown);
  });

  it('a guest exit() in the fatal exit listener carries no fatal cause', async () => {
    const { process } = processWithControl();
    process.on('exit', () => process.exit(2));
    const reason = new Error('V9');
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    handleRealmUnhandledRejection(reason, promise);

    const signal = await awaitDrain().then(
      () => null,
      (error: unknown) => error,
    );
    expect(signal).toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 2 });
    expect((signal as Error).cause).toBeUndefined();
  });

  it('a rejection seen after exit(0) prints nothing and keeps status 0', async () => {
    const { process, frames, stderr } = processWithControl();
    const reason = new Error('V8');
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    expect(() => process.exit(0)).toThrow(exitSignal(0));
    handleRealmUnhandledRejection(reason, promise);
    await tick();

    expect(frames).toEqual([{ kind: 'control:self-exit', code: 0 }]);
    expect(stderr).toEqual([]);
    await expect(awaitDrain()).rejects.toMatchObject({ code: 'RIFTY_PROCESS_EXIT', exitCode: 0 });
  });
});

// ADR-0445 in-process host (no-COI command/runBin): no control port carries the
// exit request, so the drain is the only in-realm reader of the terminal. Node
// v24.16.0: a throwing listener exits 7 (never the natural exit's 0); an exit()
// inside a handler owns the status; a fresh invocation starts without it.
describe('in-process process without a control port (ADR-0445)', () => {
  function inProcess(): { readonly process: NodeProcess; readonly stderr: string[] } {
    const process = new NodeProcess();
    const stderr: string[] = [];
    process.stderr.write = (chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    };
    setActiveNodeProcessBootstrap(process);
    return { process, stderr };
  }

  afterEach(() => {
    setActiveNodeProcessBootstrap(null);
  });

  it('a throwing uncaughtException listener settles the drain with status 7', async () => {
    const { process, stderr } = inProcess();
    process.on('uncaughtException', () => {
      throw new Error('LISTENER');
    });

    expect(handleRealmUncaughtError(new Error('timer'))).toBe(true);

    await expect(awaitDrain()).rejects.toMatchObject({
      code: 'RIFTY_PROCESS_EXIT',
      exitCode: 7,
    });
    expect(stderr.join('')).toContain('Error: LISTENER');
  });

  it('a listener throw for an unhandled rejection settles the drain with status 7', async () => {
    const { process } = inProcess();
    process.on('uncaughtException', () => {
      throw new Error('LISTENER');
    });
    const reason = new Error('rejected');
    const promise = Promise.reject(reason);
    promise.catch(() => {});

    expect(handleRealmUnhandledRejection(reason, promise)).toBe(true);

    await expect(awaitDrain()).rejects.toMatchObject({
      code: 'RIFTY_PROCESS_EXIT',
      exitCode: 7,
    });
  });

  it('an exit() inside a handler ends the loop with its status', async () => {
    const { process } = inProcess();
    process.on('uncaughtException', () => process.exit(4));

    expect(handleRealmUncaughtError(new Error('timer'))).toBe(true);

    await expect(awaitDrain()).rejects.toMatchObject({
      code: 'RIFTY_PROCESS_EXIT',
      exitCode: 4,
    });
  });

  it('a reset invocation drains without the previous terminal', async () => {
    const { process } = inProcess();
    expect(() => process.exit(3)).toThrow(exitSignal(3));

    resetNodeProcessExit(process);

    await expect(awaitDrain()).resolves.toBeUndefined();
  });
});

// Fault row (stale-state): an async caller of exit() rejects with the exit signal,
// and Chromium reports that rejection late. On a reused no-COI process it can land
// after the next invocation began; it must not end that invocation (Node's exit()
// never rejects a caller).
describe('stale exit signal on a reused process', () => {
  it('ignores an earlier invocation exit signal and keeps the current one', async () => {
    const { process, frames } = processWithControl();
    let stale: unknown;
    try {
      process.exit(1);
    } catch (signal) {
      stale = signal;
    }
    await tick();
    resetKeepalive();
    resetNodeProcessExit(process);
    frames.length = 0;

    const promise = Promise.reject(stale);
    promise.catch(() => {});
    expect(handleRealmUnhandledRejection(stale, promise)).toBe(true);
    await tick();
    expect(frames).toEqual([]);
    await expect(awaitDrain({ capMs: 1_000 })).resolves.toBeUndefined();

    let current: unknown;
    try {
      process.exit(4);
    } catch (signal) {
      current = signal;
    }
    const pending = Promise.reject(current);
    pending.catch(() => {});
    handleRealmUnhandledRejection(current, pending);
    await expect(awaitDrain({ capMs: 1_000 })).rejects.toMatchObject({ exitCode: 4 });
  });

  it('drops an earlier invocation exit signal recorded before the reset', async () => {
    const { process } = processWithControl();
    let stale: unknown;
    try {
      process.exit(1);
    } catch (signal) {
      stale = signal;
    }
    const promise = Promise.reject(stale);
    promise.catch(() => {});
    // Late report lands after the run ended, before the next invocation resets.
    handleRealmUnhandledRejection(stale, promise);
    await tick();
    resetNodeProcessExit(process);

    expect(takeUnhandledRejection()).toBeNull();
    handleRealmUnhandledRejection(stale, promise);
    await expect(awaitDrain({ capMs: 1_000 })).resolves.toBeUndefined();
  });

  it('the drain itself skips an exit signal recorded before the reset', async () => {
    const { process } = processWithControl();
    let stale: unknown;
    try {
      process.exit(1);
    } catch (signal) {
      stale = signal;
    }
    const promise = Promise.reject(stale);
    promise.catch(() => {});
    handleRealmUnhandledRejection(stale, promise);
    await tick();
    resetNodeProcessExit(process);

    await expect(awaitDrain({ capMs: 1_000 })).resolves.toBeUndefined();
  });
});

describe('a second uncaught error after a fatal began (PR #486 round 6)', () => {
  it('is delivered on a control port: only a terminal ends that process (a throwing stack getter hung it)', () => {
    const { process } = processWithControl();
    expect(dispatchUncaughtException(new Error('first'), 'uncaughtException').kind).toBe(
      'unhandled',
    );
    expect(dispatchUncaughtException(new Error('second'), 'uncaughtException').kind).toBe(
      'unhandled',
    );
    expect(() => process.exit()).toThrow(exitSignal(1));
  });

  it('is taken silently where the drain ends the process: the first one’s report is printed', () => {
    const process = new NodeProcess();
    setActiveNodeProcessBootstrap(process);
    try {
      dispatchUncaughtException(new Error('first'), 'uncaughtException');
      expect(dispatchUncaughtException(new Error('second'), 'uncaughtException').kind).toBe(
        'handled',
      );
      // A new program on the same process (a consumer's second `runNodeEntry`): its own first.
      forgetNodeProcessFatal();
      expect(dispatchUncaughtException(new Error('next'), 'uncaughtException').kind).toBe(
        'unhandled',
      );
    } finally {
      setActiveNodeProcessBootstrap(null);
    }
  });
});

// ADR-0340 (#635 queue red; browser carrier `kernel-process-terminal-drain-real-worker.spec.ts`
// "canceling a real Chromium Worker global error…"): rifty's realm trap begins the fatal before a
// guest listener after it can cancel the report. A canceled report ends nothing: a timer due beside
// the error still runs. Any report of that fatal left uncanceled ends it: the timer runs never; a
// later error after a canceled one is a fatal of its own (#635 fix review rounds 1–3).
describe('a guest-canceled realm error report (ADR-0340)', () => {
  type Trapped = Parameters<typeof installUnhandledErrorTrap>[0];
  const a = new Error('a');
  const rows: readonly (readonly [string, readonly (readonly [unknown, boolean])[], boolean])[] = [
    ['its report canceled', [[a, true]], true],
    ['its report not canceled', [[a, false]], false],
    [
      'a later error canceled',
      [
        [a, false],
        [new Error('b'), true],
      ],
      false,
    ],
    [
      'canceled, a later error not',
      [
        [a, true],
        [new Error('b'), false],
      ],
      false,
    ],
    [
      'canceled, a later error canceled too',
      [
        [a, true],
        [new Error('b'), true],
      ],
      true,
    ],
    [
      'the same error again, canceled',
      [
        [a, false],
        [a, true],
      ],
      false,
    ],
    [
      'the same primitive again, canceled',
      [
        ['p', false],
        ['p', true],
      ],
      false,
    ],
  ];
  const fixtures = {
    'control port': () => void processWithControl(),
    'drain-only': () => setActiveNodeProcessBootstrap(new NodeProcess()),
  };

  afterEach(() => {
    setActiveNodeProcessBootstrap(null);
  });

  function trappedRealm(cancels: readonly boolean[]): EventTarget {
    const realm = new EventTarget();
    installUnhandledErrorTrap(realm as unknown as Trapped);
    let seen = 0;
    realm.addEventListener('error', (event) => {
      if (cancels[seen++] === true) event.preventDefault();
    });
    return realm;
  }

  function report(realm: EventTarget, error: unknown): void {
    realm.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { error }));
  }

  for (const [host, setUp] of Object.entries(fixtures)) {
    for (const [label, reports, runs] of rows) {
      it(`${host}, ${label}: a timer due beside it ${runs ? 'runs' : 'never runs'}`, async () => {
        setUp();
        const realm = trappedRealm(reports.map(([, cancel]) => cancel));
        const ran: string[] = [];
        riftySetTimeout(() => ran.push('timer'), 1);
        // One checkpoint: every report is dispatched before the first one's check runs.
        for (const [error] of reports) report(realm, error);
        await tick();
        expect(ran).toEqual(runs ? ['timer'] : []);
      });
    }
  }

  // A guest's own `dispatchEvent` inside its listener (Chromium dispatches no nested report:
  // `reportError` or a throw there reaches the Worker's `onerror` only, probe #635). The event
  // phase is Chromium's: in dispatch until the last listener returned (Node's reads 0 after the first).
  for (const [host, setUp] of Object.entries(fixtures)) {
    it(`${host}, canceled, then a nested error canceled too: a timer due beside it runs`, async () => {
      setUp();
      const realm = new EventTarget();
      installUnhandledErrorTrap(realm as unknown as Trapped);
      const nested = (error: Error): Event => {
        let phase = 2;
        const event = Object.assign(new Event('error', { cancelable: true }), { error });
        Object.defineProperty(event, 'eventPhase', { get: () => phase });
        realm.dispatchEvent(event);
        phase = 0;
        return event;
      };
      let depth = 0;
      realm.addEventListener('error', (event) => {
        event.preventDefault();
        if (depth++ === 0) nested(new Error('inner'));
      });
      const ran: string[] = [];
      riftySetTimeout(() => ran.push('timer'), 1);
      nested(a);
      await tick();
      expect(ran).toEqual(['timer']);
    });
  }

  it("an exit() whose 'exit' listener reported a fatal, then threw: the fatal stands", async () => {
    const { process } = processWithControl();
    const realm = trappedRealm([false]);
    process.on('exit', () => {
      report(realm, new Error('inner'));
      throw new Error('outer');
    });
    const ran: string[] = [];
    riftySetTimeout(() => ran.push('timer'), 1);
    expect(() => process.exit(0)).toThrow('outer');
    await tick();
    expect(ran).toEqual([]);
  });
});
