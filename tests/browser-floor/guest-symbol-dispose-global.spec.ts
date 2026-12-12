import { readFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { build, transformSync } from 'esbuild';
import ts from 'typescript';

const root = process.cwd();
const fixture = (name: string) =>
  readFileSync(resolve(root, 'tests/browser-floor/fixtures', name), 'utf8');
const wasm = readFileSync(
  createRequire(resolve(root, 'packages/runtime-js/package.json')).resolve(
    '@jitl/quickjs-wasmfile-release-sync/wasm',
  ),
);

const SYNC_USING_SOURCE = `
function runSyncUsing<T extends Disposable>(acquire: () => T) {
  let resource: T;
  {
    using r = acquire();
    resource = r;
  }
  return resource;
}
module.exports = runSyncUsing;
`;

const ASYNC_USING_SOURCE = `
async function runAsyncUsing<T extends AsyncDisposable>(acquire: () => Promise<T>) {
  let resource: T;
  {
    await using r = await acquire();
    resource = r;
  }
  return resource;
}
module.exports = runAsyncUsing;
`;

function compileDownleveled(tool: 'ts' | 'esbuild', source: string): string {
  if (tool === 'ts') {
    return ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
  }
  return transformSync(source, { loader: 'ts', target: 'es2022', format: 'cjs' }).code;
}

const TS_SYNC_CODE = compileDownleveled('ts', SYNC_USING_SOURCE);
const TS_ASYNC_CODE = compileDownleveled('ts', ASYNC_USING_SOURCE);
const ESB_SYNC_CODE = compileDownleveled('esbuild', SYNC_USING_SOURCE);
const ESB_ASYNC_CODE = compileDownleveled('esbuild', ASYNC_USING_SOURCE);

async function buildBundle(
  entry: string,
  opts: { format: 'iife' | 'esm'; resolveDir?: string; loader?: 'ts' | 'js' },
): Promise<string> {
  const result = await build({
    stdin: {
      contents: entry,
      resolveDir: opts.resolveDir ?? root,
      loader: opts.loader ?? 'ts',
    },
    bundle: true,
    format: opts.format,
    platform: 'browser',
    target: 'es2022',
    write: false,
  });
  const out = result.outputFiles[0];
  if (!out) throw new Error('esbuild produced no output');
  return out.text;
}

const PRELOADS: Record<string, string> = {
  none: '',
  own: `
    Object.defineProperty(Symbol, 'dispose', { value: Symbol('preload.dispose'), configurable: false });
    Object.defineProperty(Symbol, 'asyncDispose', { value: Symbol('preload.asyncDispose'), configurable: false });
  `,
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
  'partial-dispose-only': `
    Object.defineProperty(Symbol, 'dispose', { value: Symbol('partial.dispose'), configurable: false });
  `,
};

async function buildCoreJsPostLoadBundle(): Promise<string> {
  return buildBundle(
    `
      require('core-js/features/symbol/dispose');
      require('core-js/features/symbol/async-dispose');
      require('core-js/features/disposable-stack');
      require('core-js/features/async-disposable-stack');
    `,
    {
      format: 'iife',
      resolveDir: resolve(root, 'packages/isolate-host'),
      loader: 'js',
    },
  );
}

async function buildKernelWorkerBundle(coreJsCode: string): Promise<string> {
  const entry = `
    import { primordials } from ${JSON.stringify(resolve(root, 'packages/io/src/primordials/node-primordials.ts'))};
    import { coreBindings, createNodeStreamCore } from ${JSON.stringify(resolve(root, 'packages/io/src/streams/node/index.ts'))};
    import { EventEmitter, addAbortListener, on as eventsOn } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/events.ts'))};
    import { FileHandle } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-filehandle.ts'))};
    import { MemoryFsSync, setSyncMirror } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-sync-mirror.ts'))};
    import fs from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs.ts'))};
    import { ensureRuntimeJsBuiltinsRegistered } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/index.ts'))};
    import { publishKernelProcessSpec } from ${JSON.stringify(resolve(root, 'packages/kernel/src/index.ts'))};
    import { installNodeRuntime } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/ipc/install-process.ts'))};
    import { createModuleLoader } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/module-loader/index.ts'))};

    function loadCjs(code: string) {
      const m = { exports: {} as unknown };
      new Function('module', 'exports', code)(m, m.exports);
      return m.exports as (...args: unknown[]) => unknown;
    }

    const tsSync = loadCjs(${JSON.stringify(TS_SYNC_CODE)});
    const tsAsync = loadCjs(${JSON.stringify(TS_ASYNC_CODE)});
    const esbSync = loadCjs(${JSON.stringify(ESB_SYNC_CODE)});
    const esbAsync = loadCjs(${JSON.stringify(ESB_ASYNC_CODE)});
    const CORE_JS_CODE = ${JSON.stringify(coreJsCode)};

    function describeSymbolMember(key: 'dispose' | 'asyncDispose') {
      const d = Object.getOwnPropertyDescriptor(Symbol, key);
      if (!d) return null;
      return {
        hasGetter: typeof d.get === 'function',
        typeof: typeof d.value,
        str: typeof d.value === 'symbol' ? String(d.value) : null,
        keyFor: typeof d.value === 'symbol' ? (Symbol.keyFor(d.value) ?? null) : null,
        writable: d.writable ?? null,
        enumerable: d.enumerable ?? null,
        configurable: d.configurable ?? null,
      };
    }

    async function tryRow<T>(fn: () => Promise<T> | T) {
      try {
        return { ok: true, ...(await fn()) };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.name + ': ' + err.message : String(err),
        };
      }
    }

    self.onmessage = async (event: MessageEvent<{ kind: 'node' | 'wasi' | 'vm' | 'family' }>) => {
      try {
        const ch = new MessageChannel();
        const isWasi = event.data?.kind === 'wasi';
        const spec = {
          pid: 2,
          ppid: 1,
          argv: ['node', '/first.cjs'],
          env: isWasi
            ? { __RIFTY_WASI_WASM_URL: 'https://example.invalid/app.wasm' }
            : { __RIFTY_VM_ENGINE: event.data.kind === 'vm' ? 'quickjs' : 'rewrite' },
          cwd: '/',
          stdio: {
            stdout: { write() {} },
            stderr: { write() {} },
            stdin: ch.port1,
            ipc: ch.port2,
          },
        };
        publishKernelProcessSpec(spec);
        await installNodeRuntime(spec);

        if (isWasi) {
          self.postMessage({
            ok: true,
            descDispose: describeSymbolMember('dispose'),
            descAsyncDispose: describeSymbolMember('asyncDispose'),
          });
          return;
        }

        const vfs = new MemoryFsSync();
        vfs.mkdirSync('/tmp', { recursive: true });
        vfs.writeFileSync('/tmp/f.txt', new TextEncoder().encode('hi'));
        vfs.writeFileSync(
          '/first.cjs',
          new TextEncoder().encode(
            'module.exports = { typeofDispose: typeof Symbol.dispose, typeofAsyncDispose: typeof Symbol.asyncDispose, dispose: Symbol.dispose, asyncDispose: Symbol.asyncDispose };',
          ),
        );
        setSyncMirror(vfs);
        ensureRuntimeJsBuiltinsRegistered();

        const loader = createModuleLoader(vfs, { cwd: '/' });
        if (event.data.kind === 'vm' || event.data.kind === 'family') {
          const code = event.data.kind === 'vm' ? ${JSON.stringify(fixture('vm-disposal.cjs'))} : ${JSON.stringify(fixture('disposal-family.cjs'))};
          vfs.writeFileSync('/probe.cjs', new TextEncoder().encode(code));
          const probe = loader.require('/probe.cjs', '/');
          self.postMessage({ ok: true, ...await probe('/tmp') });
          return;
        }
        const firstGuest = loader.require('/first.cjs', '/') as {
          typeofDispose: string;
          typeofAsyncDispose: string;
          dispose: unknown;
          asyncDispose: unknown;
        };

        const symDispose = (Symbol as { dispose?: unknown }).dispose;
        const symAsyncDispose = (Symbol as { asyncDispose?: unknown }).asyncDispose;

        const dSync = fs.mkdtempDisposableSync('/tmp/id-s-') as unknown as Record<PropertyKey, unknown>;
        const dAsync = (await fs.promises.mkdtempDisposable('/tmp/id-a-')) as unknown as Record<PropertyKey, unknown>;
        const fh = (await fs.promises.open('/tmp/f.txt', 'r')) as unknown as Record<PropertyKey, unknown>;
        const bindings = coreBindings();
        const fakeProcess = {
          emitWarning() {},
          nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) =>
            queueMicrotask(() => fn(...args)),
          platform: 'linux',
          stdout: {},
          stderr: {},
        };
        const core = createNodeStreamCore(bindings.internalBinding, bindings.bind, fakeProcess);
        const stream = core('stream') as {
          Readable: new (opts: { read(): void }) => Record<PropertyKey, unknown> & { destroyed: boolean };
          Writable: new (opts: { write(_c: unknown, _e: unknown, cb: () => void): void }) => Record<PropertyKey, unknown> & { destroyed: boolean };
        };
        const readable = new stream.Readable({ read() {} });
        const writable = new stream.Writable({ write(_c, _e, cb) { cb(); } });
        const ee = new EventEmitter();
        const onIter = eventsOn(ee, 'ev') as unknown as Record<PropertyKey, unknown> & {
          return(): Promise<unknown>;
        };
        const ac = new AbortController();
        const abortDisp = addAbortListener(ac.signal, () => {}) as unknown as Record<PropertyKey, unknown>;

        const identity = {
          typeofDispose: typeof symDispose,
          typeofAsyncDispose: typeof symAsyncDispose,
          hasOwnDispose: Object.hasOwn(Symbol, 'dispose'),
          hasOwnAsyncDispose: Object.hasOwn(Symbol, 'asyncDispose'),
          descDispose: describeSymbolMember('dispose'),
          descAsyncDispose: describeSymbolMember('asyncDispose'),
          disposeEqPrimordial: symDispose === primordials.SymbolDispose,
          asyncDisposeEqPrimordial: symAsyncDispose === primordials.SymbolAsyncDispose,
          firstGuestDisposeEqPrimordial: firstGuest.dispose === primordials.SymbolDispose,
          firstGuestAsyncDisposeEqPrimordial: firstGuest.asyncDispose === primordials.SymbolAsyncDispose,
          dSyncHasFn: typeof symDispose === 'symbol' && typeof dSync[symDispose] === 'function',
          dAsyncHasFn: typeof symAsyncDispose === 'symbol' && typeof dAsync[symAsyncDispose] === 'function',
          fhProtoHasFn:
            typeof symAsyncDispose === 'symbol' &&
            typeof (FileHandle.prototype as unknown as Record<PropertyKey, unknown>)[symAsyncDispose] === 'function',
          ioCoreReadableHasFn: typeof symAsyncDispose === 'symbol' && typeof readable[symAsyncDispose] === 'function',
          ioCoreWritableHasFn: typeof symAsyncDispose === 'symbol' && typeof writable[symAsyncDispose] === 'function',
          eventsAddAbortHasFn: typeof symDispose === 'symbol' && typeof abortDisp[symDispose] === 'function',
          eventsOnIterHasFn: typeof symAsyncDispose === 'symbol' && typeof onIter[symAsyncDispose] === 'function',
        };

        (dSync[primordials.SymbolDispose] as () => void)();
        await (dAsync[primordials.SymbolAsyncDispose] as () => Promise<void>)();
        await (fh[primordials.SymbolAsyncDispose] as () => Promise<void>)();
        await (readable[primordials.SymbolAsyncDispose] as () => Promise<void>)();
        await (writable[primordials.SymbolAsyncDispose] as () => Promise<void>)();
        await onIter.return();
        (abortDisp[primordials.SymbolDispose] as () => void)();

        const guestStream = loader.require('node:stream', '/');
        const lowered = {
          ts_guestReadable: await tryRow(async () => {
            await tsAsync(async () => new guestStream.Readable({ read() {} }));
          }),
          esb_guestWritable: await tryRow(async () => {
            await esbAsync(async () => new guestStream.Writable({ write(_c, _e, cb) { cb(); } }));
          }),
          ts_mkdtempSync: await tryRow(() => {
            const d = tsSync(() => fs.mkdtempDisposableSync('/tmp/ts-s-')) as { path: string };
            return { removed: !fs.existsSync(d.path) };
          }),
          esb_mkdtempSync: await tryRow(() => {
            const d = esbSync(() => fs.mkdtempDisposableSync('/tmp/esb-s-')) as { path: string };
            return { removed: !fs.existsSync(d.path) };
          }),
          ts_mkdtempAsync: await tryRow(async () => {
            const d = (await tsAsync(() => fs.promises.mkdtempDisposable('/tmp/ts-a-'))) as { path: string };
            return { removed: !fs.existsSync(d.path) };
          }),
          esb_mkdtempAsync: await tryRow(async () => {
            const d = (await esbAsync(() => fs.promises.mkdtempDisposable('/tmp/esb-a-'))) as { path: string };
            return { removed: !fs.existsSync(d.path) };
          }),
          ts_fileHandle: await tryRow(async () => {
            const h = (await tsAsync(() => fs.promises.open('/tmp/f.txt', 'r'))) as { fd: number };
            return { fd: h.fd };
          }),
          esb_fileHandle: await tryRow(async () => {
            const h = (await esbAsync(() => fs.promises.open('/tmp/f.txt', 'r'))) as { fd: number };
            return { fd: h.fd };
          }),
          ts_ioCoreReadable: await tryRow(async () => {
            const s = (await tsAsync(async () => new stream.Readable({ read() {} }))) as { destroyed: boolean };
            return { destroyed: s.destroyed };
          }),
          esb_ioCoreReadable: await tryRow(async () => {
            const s = (await esbAsync(async () => new stream.Readable({ read() {} }))) as { destroyed: boolean };
            return { destroyed: s.destroyed };
          }),
          ts_addAbort: await tryRow(() => {
            const c = new AbortController();
            let fired = 0;
            tsSync(() => addAbortListener(c.signal, () => { fired += 1; }));
            c.abort();
            return { fired };
          }),
          esb_addAbort: await tryRow(() => {
            const c = new AbortController();
            let fired = 0;
            esbSync(() => addAbortListener(c.signal, () => { fired += 1; }));
            c.abort();
            return { fired };
          }),
          ts_eventsOn: await tryRow(async () => {
            const emitter = new EventEmitter();
            await tsAsync(async () => eventsOn(emitter, 'ev'));
            return { listeners: emitter.listenerCount('ev') };
          }),
          esb_eventsOn: await tryRow(async () => {
            const emitter = new EventEmitter();
            await esbAsync(async () => eventsOn(emitter, 'ev'));
            return { listeners: emitter.listenerCount('ev') };
          }),
        };

        // Post-load guest polyfill: real core-js@3.51.0 loaded AFTER rifty
        const beforeDispose = (Symbol as { dispose?: unknown }).dispose;
        const beforeAsyncDispose = (Symbol as { asyncDispose?: unknown }).asyncDispose;
        (0, eval)(CORE_JS_CODE);
        const afterCoreJs = {
          disposeUnchanged: (Symbol as { dispose?: unknown }).dispose === beforeDispose,
          asyncDisposeUnchanged: (Symbol as { asyncDispose?: unknown }).asyncDispose === beforeAsyncDispose,
          disposeEqPrimordial: (Symbol as { dispose?: unknown }).dispose === primordials.SymbolDispose,
          asyncDisposeEqPrimordial:
            (Symbol as { asyncDispose?: unknown }).asyncDispose === primordials.SymbolAsyncDispose,
          stackDisposesFs: await tryRow(() => {
            const Stack = (globalThis as unknown as {
              DisposableStack: new () => { use<T>(v: T): T; dispose(): void };
            }).DisposableStack;
            const stack = new Stack();
            const d = stack.use(fs.mkdtempDisposableSync('/tmp/cj-s-'));
            stack.dispose();
            return { removed: !fs.existsSync(d.path) };
          }),
          asyncStackDisposesFh: await tryRow(async () => {
            const AsyncStack = (globalThis as unknown as {
              AsyncDisposableStack: new () => { use<T>(v: T): T; disposeAsync(): Promise<void> };
            }).AsyncDisposableStack;
            const stack = new AsyncStack();
            const h = stack.use(await fs.promises.open('/tmp/f.txt', 'r'));
            await stack.disposeAsync();
            return { fd: h.fd };
          }),
        };

        self.postMessage({ ok: true, identity, lowered, afterCoreJs });
      } catch (err) {
        self.postMessage({
          ok: false,
          error: err instanceof Error ? (err.stack ?? err.message) : String(err),
        });
      }
    };
  `;
  return buildBundle(entry, { format: 'iife' });
}

async function buildEntryFileBundle(entryPath: string): Promise<string> {
  const result = await build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
  });
  const out = result.outputFiles[0];
  if (!out) throw new Error(`esbuild produced no output for ${entryPath}`);
  return out.text;
}

async function buildWorkerEntryBundle(): Promise<string> {
  return buildEntryFileBundle(resolve(root, 'packages/runtime-js/src/worker-entry.ts'));
}

async function buildNoCoiToolchainOwnerBundle(): Promise<string> {
  return buildEntryFileBundle(
    resolve(root, 'packages/workbench/src/workers/no-coi-toolchain-owner.ts'),
  );
}

async function buildNoCoiChildWorkerBundle(): Promise<string> {
  return buildBundle(
    `
      import { installNoCoiChildWorker } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/ipc/no-coi-child-worker.ts'))};
      installNoCoiChildWorker();
    `,
    { format: 'esm' },
  );
}

async function buildPageSdkBundle(): Promise<string> {
  return buildBundle(
    `
      import * as sdk from ${JSON.stringify(resolve(root, 'packages/rifty/src/index.ts'))};
      import * as runtime from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/index.ts'))};
      import { primordials } from ${JSON.stringify(resolve(root, 'packages/io/src/primordials/node-primordials.ts'))};
      import { publishKernelProcessSpec } from ${JSON.stringify(resolve(root, 'packages/kernel/src/index.ts'))};
      import { installNodeRuntime } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/ipc/install-process.ts'))};
      export function installInPage() {
        const ch = new MessageChannel();
        const spec = { pid: 2, ppid: 1, argv: ['node'], env: { __RIFTY_VM_ENGINE: 'rewrite' }, cwd: '/',
          stdio: { stdin: ch.port1, ipc: ch.port2, stdout: {write() {}}, stderr: {write() {}} } };
        publishKernelProcessSpec(spec);
        installNodeRuntime(spec);
      }
      export const loaded = {
        sdkKeys: Object.keys(sdk).length,
        runtimeKeys: Object.keys(runtime).length,
        primordialDispose: String(primordials.SymbolDispose),
        primordialAsyncDispose: String(primordials.SymbolAsyncDispose),
      };
    `,
    { format: 'esm' },
  );
}

const GUEST_EVAL_PROGRAM = `
(async () => {
  const fs = require('node:fs');
  fs.mkdirSync('/tmp', { recursive: true });
  fs.writeFileSync('/tmp/f.txt', 'hi');
  function loadCjs(code) {
    const m = { exports: {} };
    new Function('module', 'exports', code)(m, m.exports);
    return m.exports;
  }
  const tsSync = loadCjs(${JSON.stringify(TS_SYNC_CODE)});
  const tsAsync = loadCjs(${JSON.stringify(TS_ASYNC_CODE)});
  const esbSync = loadCjs(${JSON.stringify(ESB_SYNC_CODE)});
  const esbAsync = loadCjs(${JSON.stringify(ESB_ASYNC_CODE)});
  const desc = (k) => {
    const d = Object.getOwnPropertyDescriptor(Symbol, k);
    return d ? { typeof: typeof d.value, str: String(d.value), keyFor: Symbol.keyFor(d.value), writable: d.writable, enumerable: d.enumerable, configurable: d.configurable } : null;
  };
  const d1 = tsSync(() => fs.mkdtempDisposableSync('/tmp/w-ts-s-'));
  const d2 = esbSync(() => fs.mkdtempDisposableSync('/tmp/w-esb-s-'));
  const a1 = await tsAsync(() => fs.promises.mkdtempDisposable('/tmp/w-ts-a-'));
  const a2 = await esbAsync(() => fs.promises.mkdtempDisposable('/tmp/w-esb-a-'));
  const h1 = await tsAsync(() => fs.promises.open('/tmp/f.txt', 'r'));
  const h2 = await esbAsync(() => fs.promises.open('/tmp/f.txt', 'r'));
  console.log(JSON.stringify({
    descDispose: desc('dispose'),
    descAsyncDispose: desc('asyncDispose'),
    tsSyncRemoved: !fs.existsSync(d1.path),
    esbSyncRemoved: !fs.existsSync(d2.path),
    tsAsyncRemoved: !fs.existsSync(a1.path),
    esbAsyncRemoved: !fs.existsSync(a2.path),
    tsFhClosed: h1.fd === -1,
    esbFhClosed: h2.fd === -1,
  }));
})()
`;

async function createNoCoiSyncFsHandler(): Promise<(bytes: Uint8Array) => Promise<Uint8Array>> {
  const result = await build({
    stdin: {
      contents: `
        import { decodeRequest, encodeBinaryReply, encodeReply, getKernelDispatcher } from ${JSON.stringify(resolve(root, 'packages/kernel/src/index.ts'))};
        import { installRuntimeJsFsHandlers } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/ipc/fs-handlers.ts'))};
        import { MemoryFsSync } from ${JSON.stringify(resolve(root, 'packages/runtime-js/src/builtins/fs-sync-mirror.ts'))};
        const fs = new MemoryFsSync();
        fs.mkdirSync('/tmp', { recursive: true });
        fs.writeFileSync('/tmp/f.txt', new TextEncoder().encode('hi'));
        const dispatcher = getKernelDispatcher();
        installRuntimeJsFsHandlers(dispatcher, () => fs);
        export async function handle(bytes) {
          try {
            const decoded = decodeRequest(bytes);
            const value = await dispatcher.dispatch(decoded, { callerPid: 3 });
            return value instanceof Uint8Array ? encodeBinaryReply(value) : encodeReply({ ok: true, value });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return encodeReply({ ok: false, error: { name: 'Error', message } });
          }
        }
      `,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    write: false,
  });
  const out = result.outputFiles[0];
  if (!out) throw new Error('esbuild produced no sync-fs handler output');
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(out.text).toString('base64')}`
  )) as { handle: (bytes: Uint8Array) => Promise<Uint8Array> };
  return mod.handle;
}

test.describe('Chromium 108 guest global Symbol.dispose / Symbol.asyncDispose', () => {
  let server: Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    const [
      coreJsCode,
      workerEntryCode,
      toolchainOwnerCode,
      noCoiChildCode,
      pageSdkCode,
      handleNoCoiSyncFs,
    ] = await Promise.all([
      buildCoreJsPostLoadBundle(),
      buildWorkerEntryBundle(),
      buildNoCoiToolchainOwnerBundle(),
      buildNoCoiChildWorkerBundle(),
      buildPageSdkBundle(),
      createNoCoiSyncFsHandler(),
    ]);
    const kernelWorkerCode = await buildKernelWorkerBundle(coreJsCode);

    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/no-coi-sync-fs' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          void handleNoCoiSyncFs(new Uint8Array(Buffer.concat(chunks))).then((bytes) => {
            res.writeHead(200, { 'content-type': 'application/octet-stream' });
            res.end(Buffer.from(bytes));
          });
        });
        return;
      }
      if (url.pathname === '/quickjs.wasm') {
        res.writeHead(200, { 'content-type': 'application/wasm' });
        res.end(wasm);
        return;
      }
      if (url.pathname === '/kernel-worker.js') {
        const preload = PRELOADS[url.searchParams.get('preload') ?? 'none'] ?? '';
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(`${preload}\n${kernelWorkerCode}`);
        return;
      }
      if (url.pathname === '/worker-entry.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(workerEntryCode);
        return;
      }
      if (url.pathname === '/toolchain-owner.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(toolchainOwnerCode);
        return;
      }
      if (url.pathname === '/no-coi-child.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(noCoiChildCode);
        return;
      }
      if (url.pathname === '/page-sdk.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(pageSdkCode);
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>guest-symbol-dispose</title>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  test.afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
  });

  async function runKernelWorker(
    page: import('@playwright/test').Page,
    preload: keyof typeof PRELOADS,
    kind: 'node' | 'wasi' | 'vm' | 'family' = 'node',
  ): Promise<Record<string, unknown>> {
    await page.goto(baseUrl);
    return page.evaluate(
      ({ mode, workerKind }) =>
        new Promise<Record<string, unknown>>((resolvePromise) => {
          const worker = new Worker(`/kernel-worker.js?preload=${mode}`);
          worker.onerror = (event) => {
            event.preventDefault();
            worker.terminate();
            resolvePromise({ ok: false, loadError: event.message || 'Worker error' });
          };
          worker.onmessage = (event) => {
            worker.terminate();
            resolvePromise(event.data as Record<string, unknown>);
          };
          worker.postMessage({ kind: workerKind });
        }),
      { mode: preload, workerKind: kind },
    );
  }

  test('QuickJS shares disposal keys with passed resources on every run', async ({
    browser,
    page,
  }) => {
    const floor = browser.version().startsWith('108.');
    for (const preload of floor ? Object.keys(PRELOADS) : ['none']) {
      const result = await runKernelWorker(page, preload, 'vm');
      expect.soft(result, preload).toEqual({
        ok: true,
        sync: true,
        async: true,
        repeated: true,
        fresh: true,
        shape: true,
        keyFor: JSON.stringify([
          floor && preload === 'none' ? 'nodejs.dispose' : null,
          floor && ['none', 'partial-dispose-only'].includes(preload)
            ? 'nodejs.asyncDispose'
            : null,
        ]),
        syncMethod: 'function',
        asyncMethod: 'function',
        removed: true,
        calls: 0,
        first: 4,
        second: 5,
        retained: 12,
        nested: 16,
        removedMethod: 20,
      });
    }
  });

  test('guest loader disposal family before third-party polyfills', async ({ browser, page }) => {
    const native = browser.version().startsWith('108.') ? 'undefined' : 'function';
    expect(await runKernelWorker(page, 'none', 'family')).toEqual({
      ok: true,
      stack: native,
      asyncStack: native,
      suppressed: native,
      iterator: native,
      asyncIterator: native,
      events: native,
      dirIterator: native,
      interval: native,
      webIterator: native,
      dir: 'undefined',
      dirAsync: 'undefined',
      readable: 'undefined',
      writable: 'undefined',
      streamIterator: 'undefined',
      readlineIterator: 'undefined',
      watch: 'NotImplementedError',
    });
  });

  test('installs Node 20.19 Symbol.dispose/asyncDispose before guest modules in a kernel Node worker and passes TS 5.9, esbuild 0.28, and post-load core-js on real Chromium 108', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    const result = await runKernelWorker(page, 'none');
    expect(result).toEqual({
      ok: true,
      identity: {
        typeofDispose: 'symbol',
        typeofAsyncDispose: 'symbol',
        hasOwnDispose: true,
        hasOwnAsyncDispose: true,
        descDispose: {
          hasGetter: false,
          typeof: 'symbol',
          str: 'Symbol(nodejs.dispose)',
          keyFor: 'nodejs.dispose',
          writable: false,
          enumerable: false,
          configurable: false,
        },
        descAsyncDispose: {
          hasGetter: false,
          typeof: 'symbol',
          str: 'Symbol(nodejs.asyncDispose)',
          keyFor: 'nodejs.asyncDispose',
          writable: false,
          enumerable: false,
          configurable: false,
        },
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        firstGuestDisposeEqPrimordial: true,
        firstGuestAsyncDisposeEqPrimordial: true,
        dSyncHasFn: true,
        dAsyncHasFn: true,
        fhProtoHasFn: true,
        ioCoreReadableHasFn: true,
        ioCoreWritableHasFn: true,
        eventsAddAbortHasFn: true,
        // Chromium < 127 %AsyncIteratorPrototype% lacks [Symbol.asyncDispose] (same as Node 20.19.0).
        eventsOnIterHasFn: false,
      },
      lowered: {
        ts_mkdtempSync: { ok: true, removed: true },
        esb_mkdtempSync: { ok: true, removed: true },
        ts_mkdtempAsync: { ok: true, removed: true },
        esb_mkdtempAsync: { ok: true, removed: true },
        ts_fileHandle: { ok: true, fd: -1 },
        esb_fileHandle: { ok: true, fd: -1 },
        ts_guestReadable: { ok: false, error: 'TypeError: Object not disposable.' },
        esb_guestWritable: { ok: false, error: 'TypeError: Object not disposable' },
        ts_ioCoreReadable: { ok: true, destroyed: true },
        esb_ioCoreReadable: { ok: true, destroyed: true },
        ts_addAbort: { ok: true, fired: 0 },
        esb_addAbort: { ok: true, fired: 0 },
        ts_eventsOn: { ok: false, error: 'TypeError: Object not disposable.' },
        esb_eventsOn: { ok: false, error: 'TypeError: Object not disposable' },
      },
      afterCoreJs: {
        disposeUnchanged: true,
        asyncDisposeUnchanged: true,
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        stackDisposesFs: { ok: true, removed: true },
        asyncStackDisposesFh: { ok: true, fd: -1 },
      },
    });
  });

  test('preserves pre-load own/inherited/getter polyfills and fills only the missing symbol on partial engines (Chromium 125–126 shape)', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);

    const own = await runKernelWorker(page, 'own');
    expect(own).toMatchObject({
      ok: true,
      identity: {
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        descDispose: { str: 'Symbol(preload.dispose)', keyFor: null },
        descAsyncDispose: { str: 'Symbol(preload.asyncDispose)', keyFor: null },
      },
      lowered: {
        ts_mkdtempSync: { ok: true, removed: true },
        esb_mkdtempSync: { ok: true, removed: true },
        ts_fileHandle: { ok: true, fd: -1 },
        esb_fileHandle: { ok: true, fd: -1 },
      },
    });

    const inherited = await runKernelWorker(page, 'inherited');
    expect(inherited).toMatchObject({
      ok: true,
      identity: {
        hasOwnDispose: true,
        hasOwnAsyncDispose: false,
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        descAsyncDispose: null,
      },
      lowered: {
        ts_mkdtempSync: { ok: true, removed: true },
        esb_mkdtempAsync: { ok: true, removed: true },
        ts_fileHandle: { ok: true, fd: -1 },
      },
    });

    const getter = await runKernelWorker(page, 'getter');
    expect(getter).toMatchObject({
      ok: true,
      identity: {
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        descAsyncDispose: { hasGetter: true, configurable: true },
      },
      lowered: {
        ts_mkdtempSync: { ok: true, removed: true },
        ts_fileHandle: { ok: true, fd: -1 },
      },
    });

    const partial = await runKernelWorker(page, 'partial-dispose-only');
    expect(partial).toMatchObject({
      ok: true,
      identity: {
        disposeEqPrimordial: true,
        asyncDisposeEqPrimordial: true,
        descDispose: { str: 'Symbol(partial.dispose)', keyFor: null },
        descAsyncDispose: {
          str: 'Symbol(nodejs.asyncDispose)',
          keyFor: 'nodejs.asyncDispose',
          writable: false,
          enumerable: false,
          configurable: false,
        },
      },
      lowered: {
        ts_mkdtempSync: { ok: true, removed: true },
        esb_mkdtempSync: { ok: true, removed: true },
        ts_mkdtempAsync: { ok: true, removed: true },
        esb_mkdtempAsync: { ok: true, removed: true },
        ts_fileHandle: { ok: true, fd: -1 },
        esb_fileHandle: { ok: true, fd: -1 },
      },
    });
  });

  test('installs in worker-entry (REPL/generic SDK), no-coi-toolchain-owner, and no-coi-child-worker, and skips WASI-only kernel workers', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    const expected = {
      descDispose: {
        typeof: 'symbol',
        str: 'Symbol(nodejs.dispose)',
        keyFor: 'nodejs.dispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
      descAsyncDispose: {
        typeof: 'symbol',
        str: 'Symbol(nodejs.asyncDispose)',
        keyFor: 'nodejs.asyncDispose',
        writable: false,
        enumerable: false,
        configurable: false,
      },
      tsSyncRemoved: true,
      esbSyncRemoved: true,
      tsAsyncRemoved: true,
      esbAsyncRemoved: true,
      tsFhClosed: true,
      esbFhClosed: true,
    };

    // 1. WASI-only kernel worker must stay untouched.
    const wasi = await runKernelWorker(page, 'none', 'wasi');
    expect(wasi).toEqual({ ok: true, descDispose: null, descAsyncDispose: null });

    await page.goto(baseUrl);
    const workerName =
      'rifty-worker-config={"vmEngine":"rewrite","storage":{"persistence":"ephemeral"}}';

    // 2. Generic SDK / Playground REPL worker (`packages/runtime-js/src/worker-entry.ts`).
    const replResult = await page.evaluate(
      ({ name, code }) =>
        new Promise<Record<string, unknown>>((resolvePromise) => {
          const worker = new Worker('/worker-entry.js', { type: 'module', name });
          let stdout = '';
          worker.onerror = (e) => {
            e.preventDefault();
            worker.terminate();
            resolvePromise({ ok: false, error: e.message });
          };
          worker.onmessage = (e) => {
            const msg = e.data as {
              type?: string;
              chunk?: string;
              result?: { ok: boolean; error?: unknown };
            };
            if (msg.type === 'ready') {
              worker.postMessage({ type: 'eval', request: { id: 1, code } });
            } else if (msg.type === 'stdout') {
              stdout += msg.chunk ?? '';
            } else if (msg.type === 'result') {
              worker.terminate();
              resolvePromise({ ok: msg.result?.ok ?? false, stdout, error: msg.result?.error });
            }
          };
        }),
      { name: workerName, code: GUEST_EVAL_PROGRAM },
    );
    expect(replResult.ok, JSON.stringify(replResult.error ?? null)).toBe(true);
    expect(JSON.parse(String(replResult.stdout).trim())).toEqual(expected);

    // 3. No-COI toolchain owner worker (`packages/workbench/src/workers/no-coi-toolchain-owner.ts`).
    const ownerResult = await page.evaluate(
      ({ name, code }) =>
        new Promise<Record<string, unknown>>((resolvePromise) => {
          const worker = new Worker('/toolchain-owner.js', { type: 'module', name });
          let stdout = '';
          worker.onerror = (e) => {
            e.preventDefault();
            worker.terminate();
            resolvePromise({ ok: false, error: e.message });
          };
          worker.onmessage = (e) => {
            const msg = e.data as {
              type?: string;
              chunk?: string;
              result?: { ok: boolean; error?: unknown };
            };
            if (msg.type === 'toolchain-ready') {
              worker.postMessage({ type: 'eval', request: { id: 1, code } });
            } else if (msg.type === 'stdout') {
              stdout += msg.chunk ?? '';
            } else if (msg.type === 'result') {
              worker.terminate();
              resolvePromise({ ok: msg.result?.ok ?? false, stdout, error: msg.result?.error });
            }
          };
        }),
      { name: workerName, code: GUEST_EVAL_PROGRAM },
    );
    expect(ownerResult.ok, JSON.stringify(ownerResult.error ?? null)).toBe(true);
    expect(JSON.parse(String(ownerResult.stdout).trim())).toEqual(expected);

    // 4. No-COI child worker (`packages/runtime-js/src/ipc/no-coi-child-worker.ts`).
    const childCode = `
      const desc = (k) => {
        const d = Object.getOwnPropertyDescriptor(Symbol, k);
        return d ? { typeof: typeof d.value, str: String(d.value), keyFor: Symbol.keyFor(d.value), writable: d.writable, enumerable: d.enumerable, configurable: d.configurable } : null;
      };
      const events = require('node:events');
      const ac = new AbortController();
      const disp = events.addAbortListener(ac.signal, () => {});
      const hasFn = typeof disp[Symbol.dispose] === 'function';
      disp[Symbol.dispose]();
      process.stdout.write(JSON.stringify({ descDispose: desc('dispose'), descAsyncDispose: desc('asyncDispose'), hasFn }));
    `;
    const noCoiChildResult = await page.evaluate(
      (code) =>
        new Promise<Record<string, unknown>>((resolvePromise) => {
          const worker = new Worker('/no-coi-child.js', { type: 'module' });
          const control = new MessageChannel();
          const stdin = new MessageChannel();
          const decoder = new TextDecoder();
          let stdout = '';
          let stderr = '';
          worker.onerror = (e) => {
            e.preventDefault();
            worker.terminate();
            resolvePromise({ ok: false, error: e.message });
          };
          control.port1.onmessage = (e) => {
            const frame = e.data as { kind?: string; bytes?: Uint8Array; code?: number };
            if (frame.kind === 'stdout' && frame.bytes) stdout += decoder.decode(frame.bytes);
            if (frame.kind === 'stderr' && frame.bytes) stderr += decoder.decode(frame.bytes);
            if (frame.kind === 'control:self-exit') {
              worker.terminate();
              resolvePromise({ ok: frame.code === 0, exitCode: frame.code, stdout, stderr });
            }
          };
          worker.onmessage = (e) => {
            if ((e.data as { type?: string })?.type === 'no-coi-child-ready') {
              worker.postMessage(
                {
                  type: 'no-coi-child-init',
                  transport: {
                    endpoint: `${location.origin}/no-coi-sync-fs`,
                    workerUrl: '/no-coi-child.js',
                  },
                  pid: 3,
                  ppid: 1,
                  argv: ['node', '-e', code],
                  cwd: '/',
                  env: {},
                  ipc: 'none',
                  execArgv: [],
                  eval: { source: code, print: false, execArgv: [] },
                  vmEngine: 'rewrite',
                },
                [control.port2, stdin.port2],
              );
            }
          };
        }),
      childCode,
    );
    expect(
      noCoiChildResult.ok,
      String(noCoiChildResult.stderr ?? noCoiChildResult.error ?? ''),
    ).toBe(true);
    expect(JSON.parse(String(noCoiChildResult.stdout))).toEqual({
      descDispose: expected.descDispose,
      descAsyncDispose: expected.descAsyncDispose,
      hasFn: true,
    });
  });

  test('never defines Symbol.dispose or Symbol.asyncDispose in the embedder page realm on Chromium 108', async ({
    browser,
    page,
  }) => {
    expect(browser.version()).toMatch(/^108\./u);
    await page.goto(baseUrl);
    const result = await page.evaluate(async () => {
      const before = {
        dispose: Object.getOwnPropertyDescriptor(Symbol, 'dispose') ?? null,
        asyncDispose: Object.getOwnPropertyDescriptor(Symbol, 'asyncDispose') ?? null,
      };
      const mod = await import('/page-sdk.js');
      const after = {
        dispose: Object.getOwnPropertyDescriptor(Symbol, 'dispose') ?? null,
        asyncDispose: Object.getOwnPropertyDescriptor(Symbol, 'asyncDispose') ?? null,
      };
      mod.installInPage();
      const installed = ['dispose', 'asyncDispose'].filter((k) => k in Symbol);
      return { before, loaded: mod.loaded, after, installed };
    });
    expect(result).toEqual({
      installed: [],
      before: { dispose: null, asyncDispose: null },
      loaded: {
        sdkKeys: expect.any(Number),
        runtimeKeys: expect.any(Number),
        primordialDispose: 'Symbol(nodejs.dispose)',
        primordialAsyncDispose: 'Symbol(nodejs.asyncDispose)',
      },
      after: { dispose: null, asyncDispose: null },
    });
  });
});
