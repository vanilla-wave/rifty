import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

const root = process.cwd();

async function buildWorkerBundle(): Promise<string> {
  const entry = `
    import { installAbortSignalPatch } from ${JSON.stringify(resolve(root, 'packages/io/src/abort-signal-patch.ts'))};
    import { abortSignalEngineFacts } from ${JSON.stringify(resolve(root, 'tests/browser-unit/fixtures/abort-signal-engine-facts.ts'))};
    import { primordials } from ${JSON.stringify(resolve(root, 'packages/io/src/primordials/node-primordials.ts'))};
    import { coreBindings, createNodeStreamCore } from ${JSON.stringify(resolve(root, 'packages/io/src/streams/node/index.ts'))};
    import { MemoryFsSync, setSyncMirror } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-sync-mirror.ts'))};
    import { ensureRuntimeJsBuiltinsRegistered } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/index.ts'))};
    import fs from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs.ts'))};
    import { FileHandle } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-filehandle.ts'))};

    self.onmessage = async () => {
      try {
        const engineFacts = abortSignalEngineFacts(installAbortSignalPatch().kResistStopPropagation);
        const globals = {
          dispose: typeof Symbol.dispose,
          asyncDispose: typeof Symbol.asyncDispose,
          withResolvers: typeof Promise.withResolvers,
          abortSignalAny: typeof AbortSignal.any,
        };
        const vfs = new MemoryFsSync();
        vfs.mkdirSync('/tmp', { recursive: true });
        vfs.writeFileSync('/tmp/f.txt', new TextEncoder().encode('hi'));
        setSyncMirror(vfs);
        ensureRuntimeJsBuiltinsRegistered();

        const kDispose = Symbol.dispose ?? Symbol.for('nodejs.dispose');
        const kAsyncDispose = Symbol.asyncDispose ?? Symbol.for('nodejs.asyncDispose');

        const dSync = fs.mkdtempDisposableSync('/tmp/s-');
        const syncPath = dSync.path;
        const syncHasUndef = Object.hasOwn(dSync, 'undefined');
        const syncKeys = Object.keys(dSync);
        const syncFnType = typeof dSync[kDispose];
        dSync[kDispose]();
        const syncRemoved = !fs.existsSync(syncPath);

        const dAsync = await fs.promises.mkdtempDisposable('/tmp/a-');
        const asyncPath = dAsync.path;
        const asyncHasUndef = Object.hasOwn(dAsync, 'undefined');
        const asyncKeys = Object.keys(dAsync);
        const asyncFnType = typeof dAsync[kAsyncDispose];
        await dAsync[kAsyncDispose]();
        const asyncRemoved = !fs.existsSync(asyncPath);

        const fh = await fs.promises.open('/tmp/f.txt', 'r');
        const fhHasUndef = Object.hasOwn(FileHandle.prototype, 'undefined');
        const fhFnType = typeof fh[kAsyncDispose];
        await fh[kAsyncDispose]();
        const fhClosed = fh.fd === -1;

        const bindings = coreBindings();
        const fakeProcess = {
          emitWarning() {},
          nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
          platform: 'linux',
          stdout: {},
          stderr: {},
        };
        const core = createNodeStreamCore(bindings.internalBinding, bindings.bind, fakeProcess);
        const stream = core('stream');
        const readable = new stream.Readable({ read() {} });
        const writable = new stream.Writable({ write(_c, _e, cb) { cb(); } });
        const rAsyncType = typeof readable[kAsyncDispose];
        const wAsyncType = typeof writable[kAsyncDispose];
        await readable[kAsyncDispose]();
        await writable[kAsyncDispose]();

        // Replace globalThis.Promise after load to prove PromiseWithResolvers captured the
        // load-time intrinsic (and does not call the replaced global during core operations).
        const SavedPromise = globalThis.Promise;
        globalThis.Promise = function ReplacedPromise() {
          throw new Error('replaced Promise called');
        };
        let wrResolved = null;
        let wrRejected = null;
        const genChunks = [];
        const sink = [];
        try {
          const p1 = primordials.PromiseWithResolvers();
          p1.resolve('ok-seed');
          wrResolved = await p1.promise;
          const p2 = primordials.PromiseWithResolvers();
          p2.reject(new Error('rej-seed'));
          wrRejected = await p2.promise.catch((e) => e.message);

          // Real PromiseWithResolvers call sites in node-streams.js:
          // Duplex.from(async function*) (fromAsyncGen) and Writable.toWeb (toWeb).
          const fromGen = stream.Duplex.from(async function* () {
            yield 'A';
            yield 'B';
          });
          for await (const chunk of fromGen) genChunks.push(String(chunk));

          const dec = new TextDecoder();
          const toWebTarget = new stream.Writable({
            write(chunk, _enc, cb) {
              sink.push(typeof chunk === 'string' ? chunk : dec.decode(chunk));
              cb();
            },
          });
          const webWriter = stream.Writable.toWeb(toWebTarget).getWriter();
          await webWriter.write(new Uint8Array([67, 68]));
          await webWriter.close();
        } finally {
          globalThis.Promise = SavedPromise;
        }

        self.postMessage({
          ok: true,
          engineFacts,
          globals,
          primordials: {
            dispose: String(primordials.SymbolDispose),
            asyncDispose: String(primordials.SymbolAsyncDispose),
            withResolversType: typeof primordials.PromiseWithResolvers,
            matchesRealmDispose: primordials.SymbolDispose === kDispose,
            matchesRealmAsyncDispose: primordials.SymbolAsyncDispose === kAsyncDispose,
            wrResolved,
            wrRejected,
          },
          fs: {
            syncHasUndef,
            syncKeys,
            syncFnType,
            syncRemoved,
            asyncHasUndef,
            asyncKeys,
            asyncFnType,
            asyncRemoved,
            fhHasUndef,
            fhFnType,
            fhClosed,
          },
          stream: {
            rAsyncType,
            wAsyncType,
            rDestroyed: readable.destroyed,
            wDestroyed: writable.destroyed,
            fromGen: genChunks.join(''),
            toWeb: sink.join(''),
          },
        });
      } catch (err) {
        self.postMessage({
          ok: false,
          error: err instanceof Error ? err.name + ': ' + err.message : String(err),
        });
      }
    };
  `;
  const result = await build({
    stdin: { contents: entry, resolveDir: root, loader: 'ts' },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
  });
  const out = result.outputFiles[0];
  if (!out) throw new Error('esbuild produced no worker bundle output');
  return out.text;
}

const PRELOADS: Record<string, string> = {
  none: '',
  inherited: `
    const __proto = Object.create(Object.getPrototypeOf(Symbol));
    Object.defineProperty(__proto, 'asyncDispose', { value: Symbol('inherited.asyncDispose'), configurable: true });
    Object.setPrototypeOf(Symbol, __proto);
    Object.defineProperty(Symbol, 'dispose', { value: Symbol('own.dispose'), configurable: false });
  `,
  getter: `
    const __getterSym = Symbol('getter.asyncDispose');
    Object.defineProperty(Symbol, 'dispose', { value: Symbol('own.dispose'), configurable: false });
    Object.defineProperty(Symbol, 'asyncDispose', { get: () => __getterSym, configurable: true });
  `,
  'promise-getter': `
    const __OrigPromise = Promise;
    Object.defineProperty(Promise, 'withResolvers', {
      get() {
        return function customWithResolvers() {
          if (this !== __OrigPromise) throw new Error('wrong this');
          let resolve;
          let reject;
          const promise = new __OrigPromise((res, rej) => {
            resolve = res;
            reject = rej;
          });
          return { promise, resolve, reject };
        };
      },
      configurable: true,
    });
  `,
  'bad-symbol-type': `
    Object.defineProperty(Symbol, 'dispose', { value: 42, configurable: true });
  `,
  'bad-promise-type': `
    Object.defineProperty(Promise, 'withResolvers', { value: 42, configurable: true });
  `,
};

test.describe('Chromium 108 worker-realm ES2022 floor', () => {
  let server: Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    const workerCode = await buildWorkerBundle();
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/worker.js') {
        const preload = PRELOADS[url.searchParams.get('preload') ?? 'none'] ?? '';
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(`${preload}\n${workerCode}`);
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>browser-floor</title>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  test.afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  async function runWorker(
    page: import('@playwright/test').Page,
    preload: keyof typeof PRELOADS,
  ): Promise<Record<string, unknown>> {
    await page.goto(baseUrl);
    return page.evaluate(
      (mode) =>
        new Promise<Record<string, unknown>>((resolvePromise) => {
          const worker = new Worker(`/worker.js?preload=${mode}`);
          worker.onerror = (event) => {
            event.preventDefault();
            worker.terminate();
            resolvePromise({ ok: false, loadError: event.message || 'Worker error' });
          };
          worker.onmessage = (event) => {
            worker.terminate();
            resolvePromise(event.data as Record<string, unknown>);
          };
          worker.postMessage('run');
        }),
      preload,
    );
  }

  test('seeds dispose symbols and exercises PromiseWithResolvers (ignoring post-load Promise replacement) in a real Chromium 108 worker', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    expect(await runWorker(page, 'none')).toEqual({
      ok: true,
      engineFacts: {
        atTargetRegistrationOrder: true,
        stopFlagPersistsOnNonDom: true,
        stopPropagationDoesNotStopSameTarget: true,
        reportErrorRoutesRescuedThrow: true,
      },
      globals: {
        dispose: 'undefined',
        asyncDispose: 'undefined',
        withResolvers: 'undefined',
        abortSignalAny: 'undefined',
      },
      primordials: {
        dispose: 'Symbol(nodejs.dispose)',
        asyncDispose: 'Symbol(nodejs.asyncDispose)',
        withResolversType: 'function',
        matchesRealmDispose: true,
        matchesRealmAsyncDispose: true,
        wrResolved: 'ok-seed',
        wrRejected: 'rej-seed',
      },
      fs: {
        syncHasUndef: false,
        syncKeys: ['path', 'remove'],
        syncFnType: 'function',
        syncRemoved: true,
        asyncHasUndef: false,
        asyncKeys: ['path', 'remove'],
        asyncFnType: 'function',
        asyncRemoved: true,
        fhHasUndef: false,
        fhFnType: 'function',
        fhClosed: true,
      },
      stream: {
        rAsyncType: 'function',
        wAsyncType: 'function',
        rDestroyed: true,
        wDestroyed: true,
        fromGen: 'AB',
        toWeb: 'CD',
      },
    });
  });

  test('honors pre-loaded inherited/getter Symbol.asyncDispose and own-getter Promise.withResolvers on real Chromium 108', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    for (const [mode, expectedDispose, expectedAsync] of [
      ['inherited', 'Symbol(own.dispose)', 'Symbol(inherited.asyncDispose)'],
      ['getter', 'Symbol(own.dispose)', 'Symbol(getter.asyncDispose)'],
      ['promise-getter', 'Symbol(nodejs.dispose)', 'Symbol(nodejs.asyncDispose)'],
    ] as const) {
      const result = await runWorker(page, mode);
      expect(result, mode).toMatchObject({
        ok: true,
        primordials: {
          dispose: expectedDispose,
          asyncDispose: expectedAsync,
          matchesRealmDispose: true,
          matchesRealmAsyncDispose: true,
          wrResolved: 'ok-seed',
          wrRejected: 'rej-seed',
        },
        fs: {
          syncHasUndef: false,
          syncRemoved: true,
          asyncHasUndef: false,
          asyncRemoved: true,
          fhHasUndef: false,
          fhClosed: true,
        },
        stream: {
          rDestroyed: true,
          wDestroyed: true,
          fromGen: 'AB',
          toWeb: 'CD',
        },
      });
    }
  });

  test('fails loudly at load on real Chromium 108 when Symbol.dispose or Promise.withResolvers has the wrong type', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    const badSymbol = await runWorker(page, 'bad-symbol-type');
    expect(badSymbol.ok).toBe(false);
    expect(String(badSymbol.loadError)).toContain('SymbolDispose');

    const badPromise = await runWorker(page, 'bad-promise-type');
    expect(badPromise.ok).toBe(false);
    expect(String(badPromise.loadError)).toContain('PromiseWithResolvers');
  });
});
