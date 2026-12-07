import { type Page, expect, test } from '@playwright/test';

const workspacePath = process.cwd().replaceAll('\\', '/');
const processManagerModuleUrl = `/@fs${workspacePath}/packages/kernel/src/process-manager.ts`;
const spawnWorkerModuleUrl = `/@fs${workspacePath}/packages/kernel/src/spawn-worker.ts`;
const workerStdioModuleUrl = `/@fs${workspacePath}/packages/kernel/src/worker-stdio-drain.ts`;
const hostAssetsModuleUrl = '/src/browser-unit/workbench-vite-host-assets.ts';

type RealWorkerScenario =
  | 'natural'
  | 'busy-signal'
  | 'global-error'
  | 'canceled-global-error'
  | 'ipc-before-exit';

interface RealWorkerResult {
  readonly attestation: string;
  readonly coi: boolean;
  readonly controlFrames: readonly unknown[];
  readonly creatorErrors: readonly string[];
  readonly events: readonly string[];
  readonly exitCode: number | null;
  readonly live: boolean;
  readonly signalCode: string | null;
  readonly stderr: string;
  readonly stdout: string;
  readonly terminateCalls: number;
  readonly threadErrors: readonly unknown[];
  readonly userMessages: readonly unknown[];
}

async function runRealWorker(page: Page, scenario: RealWorkerScenario): Promise<RealWorkerResult> {
  await page.goto('/unit-harness.html');
  return await page.evaluate(
    async ({ hostAssetsUrl, processManagerUrl, scenario, spawnWorkerUrl, workerStdioUrl }) => {
      const [{ ProcessManager }, spawnWorker, workerStdio, hostAssets] = await Promise.all([
        import(/* @vite-ignore */ processManagerUrl),
        import(/* @vite-ignore */ spawnWorkerUrl),
        import(/* @vite-ignore */ workerStdioUrl),
        import(/* @vite-ignore */ hostAssetsUrl),
      ]);
      const kernelWorkerUrl = hostAssets.workbenchViteHostAssets.workers.kernel;
      const creatorErrors: string[] = [];
      const onCreatorError = (event: ErrorEvent): void => {
        creatorErrors.push(event.message);
        event.preventDefault();
      };
      globalThis.addEventListener('error', onCreatorError);
      let terminateCalls = 0;
      let outputState: SharedArrayBuffer | null = null;
      spawnWorker.setKernelWorkerUrl(kernelWorkerUrl);
      // `ipc-before-exit` seam (the engine's delivery moment, #649): the child's control-port frames
      // reach the kernel only after it handled the Worker's exit message — the order Chromium gives
      // when the two channels race. A relay holds them; rifty code runs as shipped.
      let releaseIpc: (() => void) | null = null;
      const messageListeners = new Map<unknown, EventListener>();
      spawnWorker.setWorkerFactoryForTests((url: string | URL) => {
        const real = new Worker(url, { type: 'module' });
        return {
          postMessage(message: unknown, transfer?: readonly Transferable[]) {
            const candidate = message as {
              readonly type?: unknown;
              readonly spec?: {
                readonly outputState?: unknown;
                readonly stdio?: Readonly<Record<string, MessagePort>>;
              };
            };
            if (
              candidate.type === 'init' &&
              candidate.spec?.outputState instanceof SharedArrayBuffer
            ) {
              outputState = candidate.spec.outputState;
            }
            const kernelSide = candidate.spec?.stdio?.ipc;
            if (scenario === 'ipc-before-exit' && candidate.type === 'init' && kernelSide) {
              const relay = new MessageChannel();
              const held: unknown[] = [];
              let open = false;
              relay.port1.onmessage = (event) => {
                if (open) kernelSide.postMessage(event.data);
                else held.push(event.data);
              };
              kernelSide.onmessage = (event) => relay.port1.postMessage(event.data);
              releaseIpc = () => {
                open = true;
                for (const data of held.splice(0)) kernelSide.postMessage(data);
              };
              real.postMessage(
                {
                  ...candidate,
                  spec: {
                    ...candidate.spec,
                    stdio: { ...candidate.spec?.stdio, ipc: relay.port2 },
                  },
                },
                (transfer ?? []).map((port) => (port === kernelSide ? relay.port2 : port)),
              );
              return;
            }
            real.postMessage(message, transfer as Transferable[] | undefined);
          },
          terminate() {
            terminateCalls++;
            real.terminate();
          },
          addEventListener(type: string, listener: (event: MessageEvent) => void) {
            if (type !== 'message') {
              real.addEventListener(type, listener as EventListener);
              return;
            }
            const wrapped = (event: Event): void => {
              listener(event as MessageEvent);
              if ((event as MessageEvent).data?.type === 'exit') releaseIpc?.();
            };
            messageListeners.set(listener, wrapped);
            real.addEventListener(type, wrapped);
          },
          removeEventListener(type: string, listener: (event: MessageEvent) => void) {
            real.removeEventListener(
              type,
              (type === 'message' ? messageListeners.get(listener) : undefined) ??
                (listener as EventListener),
            );
          },
        };
      });

      const source =
        scenario === 'natural'
          ? `
              process.stdout.write('real-natural-stdout');
              process.stderr.write('real-natural-stderr');
            `
          : scenario === 'busy-signal'
            ? `
                process.stdout.write('real-busy-ready');
                while (true) {}
              `
            : scenario === 'global-error'
              ? `
                  process.stdout.write('before-real-global-error');
                  setTimeout(() => {
                    throw new Error('real-global-error');
                  }, 0);
                  await new Promise(() => {});
                `
              : `
                  globalThis.addEventListener('error', (event) => {
                    event.preventDefault();
                  });
                  setTimeout(() => {
                    throw new Error('real-canceled-global-error');
                  }, 0);
                  await new Promise((resolve) => setTimeout(resolve, 50));
                  process.stdout.write('after-real-canceled-global-error');
                `;
      const childSource =
        scenario === 'ipc-before-exit'
          ? `
              const ipc = globalThis.__riftyProcessSpec__.stdio.ipc;
              ipc.postMessage({ kind: 'ipc:message', payload: 'before-exit' });
              ipc.postMessage({ kind: 'ipc:error', payload: 'error-before-exit' });
            `
          : source;
      const manager = new ProcessManager();
      const handle = manager.spawnWorker(`real-${scenario}`, {
        entry: {
          kind: 'source',
          code: childSource,
          sourceUrl: `browser-unit://real-${scenario}.js`,
        },
        argv: [`real-${scenario}`],
        env: {},
        cwd: '/',
        ...(scenario === 'natural' ||
        scenario === 'canceled-global-error' ||
        scenario === 'ipc-before-exit'
          ? {}
          : { serve: true }),
      });
      if (handle.kind !== 'worker') throw new Error('expected real Worker handle');

      const events: string[] = [];
      const controlFrames: unknown[] = [];
      const userMessages: unknown[] = [];
      let stdout = '';
      let stderr = '';
      let ready: (() => void) | undefined;
      const outputReady = new Promise<void>((resolve) => {
        ready = resolve;
      });
      handle.stdout().on('data', (chunk: Uint8Array) => {
        stdout += new TextDecoder().decode(chunk);
        events.push('stdout');
        if (
          stdout.includes('real-busy-ready') ||
          stdout.includes('after-real-canceled-global-error')
        ) {
          ready?.();
        }
      });
      handle.stderr().on('data', (chunk: Uint8Array) => {
        stderr += new TextDecoder().decode(chunk);
        events.push('stderr');
      });
      handle.ports.ipc.addEventListener('message', (event: MessageEvent) => {
        const frame = event.data as { readonly kind?: unknown };
        if (frame?.kind === 'control:stdio-order') controlFrames.push(frame);
      });
      handle.ports.ipc.start();
      const threadErrors: unknown[] = [];
      handle.on('message', (message: unknown) => {
        userMessages.push(message);
        events.push('message');
      });
      handle.on('ipc:error', (wire: unknown) => {
        threadErrors.push(wire);
        events.push('ipc:error');
      });
      handle.on('exit', (code: number | null, signal: string | null) => {
        events.push(`exit:${String(code)}/${String(signal)}`);
      });
      handle.on('peererror', () => events.push('peererror'));
      const closed = new Promise<void>((resolve) => {
        handle.on('close', (code: number | null, signal: string | null) => {
          events.push(`close:${String(code)}/${String(signal)}`);
          resolve();
        });
      });
      const within = <T>(promise: Promise<T>, label: string): Promise<T> =>
        Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 10_000);
          }),
        ]);

      try {
        if (scenario === 'busy-signal') {
          await within(outputReady, 'real busy Worker stdout');
          if (!handle.kill('SIGTERM')) throw new Error('busy Worker refused SIGTERM');
        }
        await within(closed, `real ${scenario} Worker close`);
        if (outputState === null) throw new Error('real Worker init did not carry output state');
        return {
          attestation: workerStdio.workerOutputAttestation(outputState),
          coi: globalThis.crossOriginIsolated === true,
          controlFrames,
          creatorErrors,
          events,
          exitCode: handle.exitCode,
          live: manager.get(handle.pid) !== null,
          signalCode: handle.signalCode,
          stderr,
          stdout,
          terminateCalls,
          threadErrors,
          userMessages,
        };
      } finally {
        if (manager.get(handle.pid) !== null) handle.kill('SIGTERM');
        spawnWorker.clearWorkerFactoryForTests();
        spawnWorker.clearKernelDispatcher();
        globalThis.removeEventListener('error', onCreatorError);
      }
    },
    {
      hostAssetsUrl: hostAssetsModuleUrl,
      processManagerUrl: processManagerModuleUrl,
      scenario,
      spawnWorkerUrl: spawnWorkerModuleUrl,
      workerStdioUrl: workerStdioModuleUrl,
    },
  );
}

test('real Chromium Worker drains natural final stdout/stderr before exit then close', async ({
  page,
}) => {
  const result = await runRealWorker(page, 'natural');

  expect(result.coi).toBe(true);
  expect(result.stdout).toBe('real-natural-stdout');
  expect(result.stderr).toBe('real-natural-stderr');
  expect(result.exitCode).toBe(0);
  expect(result.signalCode).toBeNull();
  expect(result.live).toBe(false);
  expect(result.terminateCalls).toBe(1);
  expect(result.controlFrames).toStrictEqual([
    {
      kind: 'control:stdio-order',
      stream: 'stdout',
      order: 0,
      attestation: result.attestation,
    },
    {
      kind: 'control:stdio-order',
      stream: 'stderr',
      order: 1,
      attestation: result.attestation,
    },
  ]);
  expect(result.userMessages).toEqual([]);
  const exitIndex = result.events.indexOf('exit:0/null');
  expect(exitIndex).toBeGreaterThan(result.events.lastIndexOf('stdout'));
  expect(exitIndex).toBeGreaterThan(result.events.lastIndexOf('stderr'));
  expect(result.events.at(-1)).toBe('close:0/null');
});

test('real Chromium busy-loop Worker settles SIGTERM without child cooperation', async ({
  page,
}) => {
  const result = await runRealWorker(page, 'busy-signal');

  expect(result.coi).toBe(true);
  expect(result.stdout).toBe('real-busy-ready');
  expect(result.stderr).toBe('');
  expect(result.exitCode).toBeNull();
  expect(result.signalCode).toBe('SIGTERM');
  expect(result.live).toBe(false);
  expect(result.terminateCalls).toBe(1);
  expect(result.controlFrames).toStrictEqual([
    {
      kind: 'control:stdio-order',
      stream: 'stdout',
      order: 0,
      attestation: result.attestation,
    },
  ]);
  expect(result.userMessages).toEqual([]);
  expect(result.events).toContain('exit:null/SIGTERM');
  expect(result.events.at(-1)).toBe('close:null/SIGTERM');
});

test('real Chromium global Worker error preserves output and settles failure once', async ({
  page,
}) => {
  const result = await runRealWorker(page, 'global-error');

  expect(result.coi).toBe(true);
  expect(result.stdout).toBe('before-real-global-error');
  expect(result.stderr).toContain('real-global-error');
  expect(result.creatorErrors).toEqual([]);
  expect(result.exitCode).toBe(1);
  expect(result.signalCode).toBeNull();
  expect(result.live).toBe(false);
  expect(result.terminateCalls).toBe(1);
  expect(result.controlFrames).toStrictEqual([
    {
      kind: 'control:stdio-order',
      stream: 'stdout',
      order: 0,
      attestation: result.attestation,
    },
  ]);
  expect(result.userMessages).toEqual([]);
  expect(result.events.filter((event) => event.startsWith('exit:'))).toEqual(['exit:1/null']);
  expect(result.events.at(-1)).toBe('close:1/null');
});

test('canceling a real Chromium Worker global error leaves output open for clean completion', async ({
  page,
}) => {
  const result = await runRealWorker(page, 'canceled-global-error');

  expect(result.coi).toBe(true);
  expect(result.stdout).toBe('after-real-canceled-global-error');
  expect(result.stderr).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.signalCode).toBeNull();
  expect(result.live).toBe(false);
  expect(result.terminateCalls).toBe(1);
  expect(result.controlFrames).toStrictEqual([
    {
      kind: 'control:stdio-order',
      stream: 'stdout',
      order: 0,
      attestation: result.attestation,
    },
  ]);
  expect(result.userMessages).toEqual([]);
  expect(result.events).not.toContain('peererror');
  expect(result.events.filter((event) => event.startsWith('exit:'))).toEqual(['exit:0/null']);
  expect(result.events.at(-1)).toBe('close:0/null');
});

test('real Chromium Worker delivers control frames posted before its exit, the exit message first', async ({
  page,
}) => {
  const result = await runRealWorker(page, 'ipc-before-exit');

  expect(result.coi).toBe(true);
  expect(result.userMessages).toEqual(['before-exit']);
  expect(result.threadErrors).toEqual(['error-before-exit']);
  expect(result.exitCode).toBe(0);
  expect(result.live).toBe(false);
  // Node: a thread's messages and its 'error' are delivered before 'exit' (Worker drains its ports).
  expect(result.events.filter((event) => !event.startsWith('std'))).toEqual([
    'message',
    'ipc:error',
    'exit:0/null',
    'close:0/null',
  ]);
});
