import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

const root = process.cwd();

async function buildWorkerBundle(): Promise<string> {
  const entry = `
    import { primordials } from ${JSON.stringify(resolve(root, 'packages/io/src/primordials/node-primordials.ts'))};
    import { coreBindings, createNodeStreamCore } from ${JSON.stringify(resolve(root, 'packages/io/src/streams/node/index.ts'))};
    import { MemoryFsSync, setSyncMirror } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-sync-mirror.ts'))};
    import { ensureRuntimeJsBuiltinsRegistered } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/index.ts'))};
    import fs from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs.ts'))};
    import { FileHandle } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-filehandle.ts'))};

    self.onmessage = async () => {
      try {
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

        const kDispose = Symbol.for('nodejs.dispose');
        const kAsyncDispose = Symbol.for('nodejs.asyncDispose');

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

        const web = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([65, 66]));
            controller.close();
          },
        });
        const fromWeb = stream.Readable.fromWeb(web);
        const chunks = [];
        const dec = new TextDecoder();
        for await (const chunk of fromWeb) chunks.push(dec.decode(chunk));

        self.postMessage({
          ok: true,
          globals,
          primordials: {
            dispose: String(primordials.SymbolDispose),
            asyncDispose: String(primordials.SymbolAsyncDispose),
            withResolversType: typeof primordials.PromiseWithResolvers,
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
            fromWeb: chunks.join(''),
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

test.describe('Chromium 108 worker-realm ES2022 floor', () => {
  let server: Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    const workerCode = await buildWorkerBundle();
    server = createServer((req, res) => {
      if (req.url === '/worker.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(workerCode);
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

  test('seeds dispose symbols and PromiseWithResolvers for fs and node stream core in a real Chromium 108 worker', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    await page.goto(baseUrl);
    const result = await page.evaluate(
      () =>
        new Promise<Record<string, unknown>>((resolvePromise, rejectPromise) => {
          const worker = new Worker('/worker.js');
          worker.onerror = (event) => {
            worker.terminate();
            rejectPromise(new Error(event.message || 'Worker error'));
          };
          worker.onmessage = (event) => {
            worker.terminate();
            resolvePromise(event.data as Record<string, unknown>);
          };
          worker.postMessage('run');
        }),
    );
    expect(result).toEqual({
      ok: true,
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
        fromWeb: 'AB',
      },
    });
  });
});
