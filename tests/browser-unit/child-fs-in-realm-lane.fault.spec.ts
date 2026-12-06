import { type Page, expect, test } from '@playwright/test';
import { childFsNativeTransformedModules } from '../../tools/perf/child-fs/scenario.mjs';
import { validateChildFsRawSample } from '../../tools/perf/src/child-fs-artifact.mjs';
import { gotoHarness } from './fixtures.ts';

const workspacePath = process.cwd().replaceAll('\\', '/');
const laneFixtureUrl = `/@fs${workspacePath}/tests/browser-unit/fixtures/child-fs-in-realm-lane.ts`;

/**
 * `protocol`: controlled corruption modes + a missing Worker (gate). `registry`: a real install
 * against a bogus registry path, asserting the upstream's own 404 (ADR-0586: nightly, live only).
 */
type Part = 'protocol' | 'registry';

const observe = async (page: Page, part: Part) => {
  await gotoHarness(page);
  return page.evaluate(
    async ({ laneUrl, modules, part }) => {
      const lane = await import(/* @vite-ignore */ laneUrl);

      type Listener = EventListenerOrEventListenerObject;
      const controlled = [];
      for (const mode of part === 'registry'
        ? []
        : [
            'reply-before-ready',
            'error-before-ready',
            'error-inflight',
            'messageerror',
            'messageerror-inflight',
            'duplicate-ready',
            'wrong-reply',
            'duplicate-reply',
            'path-mismatch',
            'asset-path-mismatch',
            'duplicate-vite',
            'duplicate-express',
            'terminal-error',
            'terminal-messageerror',
            'error-envelope',
            'invalid-sample',
            'wrong-backend',
            'wrong-seeded-paths',
            'wrong-written-path',
            'wrong-entries-path',
            'mixed-foreign-entry',
            'duplicate-entries-path',
            'non-string-entry',
            'wrong-kind-ready',
            'wrong-kind-booted',
            'wrong-kind-seeded',
            'wrong-kind-installed',
            'wrong-kind-read',
            'wrong-kind-written',
            'wrong-kind-vite',
            'wrong-kind-entries',
            'wrong-kind-express',
            'wrong-kind-finished',
            'extra-ready',
            'extra-booted',
            'extra-seeded',
            'extra-installed',
            'extra-read',
            'extra-written',
            'extra-vite',
            'extra-entries',
            'extra-express',
            'extra-finished',
            'success',
          ]) {
        const listeners = new Map<string, Set<Listener>>();
        let marker = 'in-realm-3';
        let versions: Record<string, string> = {};
        let terminateCalls = 0;
        const posts: unknown[] = [];
        const emit = (type: string, event: Event) => {
          for (const listener of listeners.get(type) ?? []) {
            if (typeof listener === 'function') listener(event);
            else listener.handleEvent(event);
          }
        };
        const message = (data: unknown) => emit('message', new MessageEvent('message', { data }));
        const reply = (data: Record<string, unknown>) => {
          const kind = String(data.kind);
          if (mode === `wrong-kind-${kind}`) {
            message({ ...data, kind: `not-${kind}` });
            return;
          }
          message(mode === `extra-${kind}` ? { ...data, extra: true } : data);
        };
        let rejected = false;
        let failure = '';
        let sample: unknown;
        try {
          const result = await lane.runChildFsInRealmLane(3, {
            open: () => {
              queueMicrotask(() => {
                if (mode === 'error-before-ready') {
                  emit(
                    'error',
                    new ErrorEvent('error', {
                      error: new Error('injected pre-ready Worker crash'),
                      message: 'injected pre-ready Worker crash',
                    }),
                  );
                  return;
                }
                if (mode === 'messageerror') {
                  emit('messageerror', new MessageEvent('messageerror'));
                  return;
                }
                if (mode === 'duplicate-ready') {
                  message({ kind: 'ready' });
                  message({ kind: 'ready' });
                  return;
                }
                if (mode === 'reply-before-ready') message({ kind: 'booted' });
                else reply({ kind: 'ready' });
              });
              return {
                addEventListener(type: string, listener: Listener) {
                  const entries = listeners.get(type) ?? new Set<Listener>();
                  entries.add(listener);
                  listeners.set(type, entries);
                },
                removeEventListener(type: string, listener: Listener) {
                  listeners.get(type)?.delete(listener);
                },
                postMessage(command: Record<string, unknown>) {
                  posts.push(command);
                  queueMicrotask(() => {
                    if (mode === 'error-inflight') {
                      emit(
                        'error',
                        new ErrorEvent('error', {
                          error: new Error('injected in-flight Worker crash'),
                          message: 'injected in-flight Worker crash',
                        }),
                      );
                      return;
                    }
                    if (mode === 'messageerror-inflight') {
                      emit('messageerror', new MessageEvent('messageerror'));
                      return;
                    }
                    if (mode === 'wrong-reply') {
                      message({ kind: 'installed' });
                      return;
                    }
                    if (mode === 'error-envelope') {
                      message({
                        kind: 'error',
                        error: {
                          name: 'InjectedWorkerError',
                          message: 'injected worker message',
                          stack: 'INJECTED_WORKER_STACK',
                        },
                      });
                      return;
                    }
                    if (mode === 'duplicate-reply' && command.kind === 'boot') {
                      message({ kind: 'booted', backend: 'memory' });
                      queueMicrotask(() => message({ kind: 'booted', backend: 'memory' }));
                      return;
                    }
                    if (command.kind === 'boot') {
                      reply({
                        kind: 'booted',
                        backend: mode === 'wrong-backend' ? 'opfs' : 'memory',
                      });
                    } else if (command.kind === 'seed') {
                      const files = command.files as Record<string, string>;
                      reply({
                        kind: 'seeded',
                        paths:
                          mode === 'wrong-seeded-paths'
                            ? ['/bench/wrong.js']
                            : Object.keys(files)
                                .map((path) => `${String(command.root)}${path}`)
                                .toSorted(),
                      });
                    } else if (command.kind === 'install') {
                      versions = command.dependencies as Record<string, string>;
                      reply({ kind: 'installed' });
                    } else if (command.kind === 'write') {
                      const match = String(command.contents).match(/in-realm-\d+/u);
                      if (match !== null) marker = match[0];
                      reply({
                        kind: 'written',
                        path: mode === 'wrong-written-path' ? '/bench/src/Wrong.jsx' : command.path,
                      });
                    } else if (command.kind === 'vite') {
                      const viteReply = {
                        kind: 'vite',
                        exitCode: 0,
                        rawOutput:
                          mode === 'invalid-sample'
                            ? '✓ 1 modules transformed.\n✓ built in 1s\n'
                            : `✓ ${modules} modules transformed.\n✓ built in 1s\n`,
                      };
                      if (mode === 'duplicate-vite') {
                        message(viteReply);
                        queueMicrotask(() => message(viteReply));
                      } else reply(viteReply);
                    } else if (command.kind === 'readdir') {
                      const path = '/bench/dist/assets/index.js';
                      reply({
                        kind: 'entries',
                        paths:
                          mode === 'wrong-entries-path'
                            ? ['/other/index.js']
                            : mode === 'mixed-foreign-entry'
                              ? [path, '/other/index.js']
                              : mode === 'duplicate-entries-path'
                                ? [path, path]
                                : mode === 'non-string-entry'
                                  ? [1]
                                  : [path],
                      });
                    } else if (command.kind === 'read') {
                      const path = String(command.path);
                      const dependency = path
                        .slice('/bench/node_modules/'.length)
                        .replace(/\/package\.json$/u, '');
                      reply({
                        kind: 'read',
                        path:
                          mode === 'path-mismatch' ||
                          (mode === 'asset-path-mismatch' && path.startsWith('/bench/dist/assets/'))
                            ? `${path}.wrong`
                            : path,
                        text: path.startsWith('/bench/dist/assets/')
                          ? `const x="${marker}";\n`
                          : `${JSON.stringify({ version: versions[dependency] })}\n`,
                      });
                    } else if (command.kind === 'express') {
                      const expressReply = {
                        kind: 'express',
                        exitCode: 0,
                        rawOutput: `RIFTY_EXPRESS_READY ${marker} 1\nRIFTY_EXPRESS_CLOSED ${marker}\n`,
                      };
                      reply(expressReply);
                    } else if (command.kind === 'finish') {
                      if (mode === 'duplicate-express') {
                        message({
                          kind: 'express',
                          exitCode: 0,
                          rawOutput: `RIFTY_EXPRESS_READY ${marker} 1\nRIFTY_EXPRESS_CLOSED ${marker}\n`,
                        });
                      } else if (mode === 'terminal-error') {
                        emit(
                          'error',
                          new ErrorEvent('error', {
                            error: new Error('injected terminal Worker crash'),
                            message: 'injected terminal Worker crash',
                          }),
                        );
                      } else if (mode === 'terminal-messageerror') {
                        emit('messageerror', new MessageEvent('messageerror'));
                      } else reply({ kind: 'finished' });
                    }
                  });
                },
                terminate() {
                  terminateCalls += 1;
                },
              };
            },
          });
          sample = result.sample;
        } catch (error) {
          rejected = true;
          const inspected = error instanceof Error ? error : new Error(String(error));
          failure = `${inspected.name}\n${inspected.message}\n${inspected.stack ?? ''}`;
        }
        controlled.push({ failure, mode, posts: posts.length, rejected, sample, terminateCalls });
      }

      const runRealFailure = async (registryFailure: boolean) => {
        let rejected = false;
        let terminateCalls = 0;
        let failure = '';
        const messages: unknown[] = [];
        try {
          await lane.runChildFsInRealmLane(1, {
            open(url: string) {
              const worker = new Worker(
                registryFailure ? url : '/missing-child-fs-in-realm-worker.ts',
                { type: 'module' },
              );
              worker.addEventListener('message', (event) => messages.push(event.data));
              return {
                addEventListener(
                  type: 'message' | 'messageerror' | 'error',
                  listener: EventListenerOrEventListenerObject,
                ) {
                  worker.addEventListener(type, listener);
                },
                removeEventListener(
                  type: 'message' | 'messageerror' | 'error',
                  listener: EventListenerOrEventListenerObject,
                ) {
                  worker.removeEventListener(type, listener);
                },
                postMessage(message: Record<string, unknown>) {
                  worker.postMessage(
                    registryFailure && message.kind === 'install'
                      ? { ...message, registryUrl: '/npm-registry/__missing__' }
                      : message,
                  );
                },
                terminate() {
                  terminateCalls += 1;
                  worker.terminate();
                },
              };
            },
          });
        } catch (error) {
          rejected = true;
          const inspected = error instanceof Error ? error : new Error(String(error));
          failure = `${inspected.name}\n${inspected.message}\n${inspected.stack ?? ''}`;
        }
        return { failure, messages, rejected, terminateCalls };
      };

      return {
        controlled,
        missingWorker: part === 'protocol' ? await runRealFailure(false) : null,
        registryFailure: part === 'registry' ? await runRealFailure(true) : null,
      };
    },
    { laneUrl: laneFixtureUrl, modules: childFsNativeTransformedModules(), part },
  );
};

test('protocol corruption and real Worker failures reject and terminate once', async ({ page }) => {
  test.setTimeout(240_000);
  const observed = await observe(page, 'protocol');

  expect(
    observed.controlled.map(({ failure: _failure, sample: _sample, ...entry }) => entry),
  ).toEqual([
    { mode: 'reply-before-ready', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'error-before-ready', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'error-inflight', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'messageerror', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'messageerror-inflight', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'duplicate-ready', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-reply', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'duplicate-reply', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'path-mismatch', posts: 4, rejected: true, terminateCalls: 1 },
    { mode: 'asset-path-mismatch', posts: 14, rejected: true, terminateCalls: 1 },
    { mode: 'duplicate-vite', posts: 12, rejected: true, terminateCalls: 1 },
    { mode: 'duplicate-express', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'terminal-error', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'terminal-messageerror', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'error-envelope', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'invalid-sample', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-backend', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-seeded-paths', posts: 2, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-written-path', posts: 11, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-entries-path', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'mixed-foreign-entry', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'duplicate-entries-path', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'non-string-entry', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-ready', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-booted', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-seeded', posts: 2, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-installed', posts: 3, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-read', posts: 4, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-written', posts: 11, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-vite', posts: 12, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-entries', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-express', posts: 15, rejected: true, terminateCalls: 1 },
    { mode: 'wrong-kind-finished', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'extra-ready', posts: 0, rejected: true, terminateCalls: 1 },
    { mode: 'extra-booted', posts: 1, rejected: true, terminateCalls: 1 },
    { mode: 'extra-seeded', posts: 2, rejected: true, terminateCalls: 1 },
    { mode: 'extra-installed', posts: 3, rejected: true, terminateCalls: 1 },
    { mode: 'extra-read', posts: 4, rejected: true, terminateCalls: 1 },
    { mode: 'extra-written', posts: 11, rejected: true, terminateCalls: 1 },
    { mode: 'extra-vite', posts: 12, rejected: true, terminateCalls: 1 },
    { mode: 'extra-entries', posts: 13, rejected: true, terminateCalls: 1 },
    { mode: 'extra-express', posts: 15, rejected: true, terminateCalls: 1 },
    { mode: 'extra-finished', posts: 16, rejected: true, terminateCalls: 1 },
    { mode: 'success', posts: 16, rejected: false, terminateCalls: 1 },
  ]);
  const envelope = observed.controlled.find(({ mode }) => mode === 'error-envelope')?.failure;
  expect(envelope).toContain('InjectedWorkerError');
  expect(envelope).toContain('injected worker message');
  expect(envelope).toContain('INJECTED_WORKER_STACK');
  const controlledSuccess = observed.controlled.find(({ mode }) => mode === 'success')?.sample;
  expect(controlledSuccess).toMatchObject({
    lane: 'in-realm',
    topology: 'single-in-realm-worker',
    ordinal: 3,
    vite: { marker: 'in-realm-3' },
    express: { marker: 'in-realm-3' },
  });
  expect(validateChildFsRawSample(controlledSuccess).vite.transformedModules).toBe(
    childFsNativeTransformedModules(),
  );
  expect(observed.missingWorker).toMatchObject({ rejected: true, terminateCalls: 1 });
  expect(observed.missingWorker?.failure).not.toBe('');
});

test(
  'a real Worker install against a missing registry path rejects with the upstream error, terminates once',
  { tag: '@registry-nightly' },
  async ({ page }) => {
    test.setTimeout(240_000);
    const observed = await observe(page, 'registry');
    expect(observed.registryFailure).toMatchObject({ rejected: true, terminateCalls: 1 });
    const registryEnvelope = observed.registryFailure?.messages.find(
      (message) =>
        typeof message === 'object' &&
        message !== null &&
        (message as { readonly kind?: unknown }).kind === 'error',
    ) as
      | {
          readonly kind: 'error';
          readonly error: {
            readonly name: string;
            readonly message: string;
            readonly stack: string;
          };
        }
      | undefined;
    expect(Object.keys(registryEnvelope ?? {}).toSorted()).toEqual(['error', 'kind']);
    expect(Object.keys(registryEnvelope?.error ?? {}).toSorted()).toEqual([
      'message',
      'name',
      'stack',
    ]);
    expect(registryEnvelope?.error.name).toBe('Error');
    // Replay still fetches exact-version packuments the lock cannot carry (esbuild-wasm,
    // @rollup/wasm-node, its native optional); esbuild-wasm is first, so it fails first.
    // 404 is npmjs's answer via the dev proxy (apps/playground/vite.config.ts) for an
    // unscoped bogus path — upstream behavior, as the old scoped-path 405 was.
    expect(registryEnvelope?.error.message).toBe('Failed to fetch packument esbuild-wasm: 404');
    expect(registryEnvelope?.error.stack).toContain(registryEnvelope?.error.message);
    expect(registryEnvelope?.error.stack).toContain('registry.ts');
    expect(observed.registryFailure?.failure).toContain(registryEnvelope?.error.name);
    expect(observed.registryFailure?.failure).toContain(registryEnvelope?.error.message);
    expect(observed.registryFailure?.failure).toContain(registryEnvelope?.error.stack);
  },
);
