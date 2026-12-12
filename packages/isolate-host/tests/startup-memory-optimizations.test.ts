/**
 * Parity, regression & fault tests for isolate startup/memory optimizations:
 * - V8 startup snapshot intrinsics parity vs real Node (Buffer/SAB, util.types, stream, Error key order)
 * - Standby isolate reuse & freshness at identical memoryLimitMb across SAB toggles
 * - Lazy `eval-ts.js` TypeScript `-e` detection (worker + classic `createHostBridge` + caret column parity)
 * - Host-backed lazy template & async-warmed worker CJS cache: invalidation, `Object.prototype` hardening,
 *   `Uint8Array[Symbol.hasInstance]` poison, 0-byte write on lazy files, `WebAssembly` mutation before CJS import,
 *   custom extension hook delegating to default `.js`, and neighbouring call deadline during cold misses.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHostBridge, packTemplate, templateIndexAsync } from '@riftydev/isolate-guest';
import ivm from 'isolated-vm';
import { describe, expect, it } from 'vitest';
import { EvalTsMemoryError, classifyEvalTsOffThread } from '../src/child/eval-ts.ts';
import { templateHostCallbacks } from '../src/child/host-template.ts';
import { SnapshotPool } from '../src/child/snapshots.ts';
import { createSandbox, registerTemplate, runCode } from '../src/index.ts';

/** Run `code` in real Node (`--no-node-snapshot` matching the worker) and capture stdout/stderr/status. */
function runRealNode(code: string): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = execFileSync(process.execPath, ['-e', code], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { stdout, stderr: '', exitCode: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', exitCode: e.status ?? 1 };
  }
}

/** Build a minimal valid `produceDependencySnapshot` tar.gz holding `files` under `payload/node_modules/`. */
function makeTemplateArtifact(files: Readonly<Record<string, string>>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  const addEntry = (name: string, body: Uint8Array | null) => {
    const header = new Uint8Array(512);
    const put = (offset: number, value: string) => header.set(enc.encode(value), offset);
    const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, '0')}\0`;
    put(0, name);
    put(100, octal(body === null ? 0o755 : 0o644, 8));
    put(108, octal(0, 8));
    put(116, octal(0, 8));
    put(124, octal(body === null ? 0 : body.byteLength, 12));
    put(136, octal(0, 12));
    header.fill(0x20, 148, 156);
    header[156] = body === null ? 0x35 : 0x30;
    put(257, 'ustar\0');
    put(263, '00');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i] as number;
    put(148, `${sum.toString(8).padStart(6, '0')}\0 `);
    chunks.push(header);
    if (body !== null && body.byteLength > 0) {
      chunks.push(body);
      const rem = body.byteLength % 512;
      if (rem !== 0) chunks.push(new Uint8Array(512 - rem));
    }
  };
  const manifest = JSON.stringify({
    version: 5,
    profile: 'frozen',
    templateId: `test-${Math.random().toString(36).slice(2)}`,
    packages: {},
    deps: {},
  });
  const dirs = new Set<string>(['rifty/', 'payload/', 'payload/node_modules/']);
  for (const rel of Object.keys(files)) {
    const parts = rel.split('/');
    let cur = 'payload/node_modules/';
    for (let i = 0; i < parts.length - 1; i++) {
      cur += `${parts[i]}/`;
      dirs.add(cur);
    }
  }
  for (const d of [...dirs].sort()) addEntry(d, null);
  addEntry('rifty/manifest.json', enc.encode(manifest));
  addEntry('payload/package.json', enc.encode('{"name":"demo-app","version":"1.0.0"}'));
  addEntry('payload/package-lock.json', enc.encode('{"lockfileVersion":3}'));
  for (const [rel, text] of Object.entries(files)) {
    addEntry(`payload/node_modules/${rel}`, enc.encode(text));
  }
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const tar = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    tar.set(c, off);
    off += c.byteLength;
  }
  return new Uint8Array(gzipSync(tar));
}

describe('V8 snapshot intrinsics parity vs real Node', () => {
  it('matches real Node for SharedArrayBuffer Buffer/util.types/streams and snapshot-absent globals', async () => {
    const probe = `
      const util = require('util');
      const { Readable } = require('stream');
      const sab = new SharedArrayBuffer(5);
      const view = new Uint8Array(sab);
      view[0] = 7;
      const buf = Buffer.from(sab);
      buf[1] = 42;
      const r = Readable.from([buf]);
      const chunks = [];
      r.on('data', (c) => chunks.push(c[0], c[1]));
      r.on('end', () => {
        console.log(JSON.stringify({
          bufLen: buf.length,
          aliased: [view[0], view[1], buf[0], buf[1]],
          byteLen: Buffer.byteLength(sab),
          isSab: util.types.isSharedArrayBuffer(sab),
          isAny: util.types.isAnyArrayBuffer(sab),
          isNativeErr: util.types.isNativeError(new Error('x')),
          errorIsError: Error.isError(new Error('x')),
          hasFloat16: typeof Float16Array === 'function',
          hasSuppressed: typeof SuppressedError === 'function',
          hasDisposable: typeof DisposableStack === 'function',
          stackLimit: Error.stackTraceLimit,
          streamChunks: chunks,
        }));
      });
    `;
    const node = runRealNode(probe);
    expect(node.exitCode).toBe(0);
    const rifty = await runCode(probe);
    expect(rifty.exitCode).toBe(0);
    expect(rifty.stderr).toBe('');
    expect(JSON.parse(rifty.stdout)).toEqual(JSON.parse(node.stdout));
  });
});

describe('lazy eval-ts.js TypeScript -e detection (worker + classic embedder)', () => {
  it('throws runtime-js.node-eval-typescript-context on TS syntax and matches Node caret column on malformed typed const', async () => {
    const tsRun = await runCode('const x: number = 1; console.log(x);');
    expect(tsRun.exitCode).toBe(1);
    expect(tsRun.stderr).toContain('runtime-js.node-eval-typescript-context');

    const esmRun = await runCode("import x from 'y';");
    expect(esmRun.exitCode).toBe(1);
    expect(esmRun.stderr).toContain('isolate-host.node-eval-esm');

    const badJs = await runCode('const x = ;');
    expect(badJs.exitCode).toBe(1);
    expect(badJs.stderr).toContain('SyntaxError');
    expect(badJs.stderr).not.toContain('node-eval-typescript-context');

    // Caret column on malformed typed `const x: number;` matches Node's `nodeEvalConstBindingMarker`.
    const malformedTyped = 'const x: number;';
    const nodeCaret = runRealNode(malformedTyped)
      .stderr.split('\n')
      .find((l) => /^\s*\^+\s*$/.test(l));
    const riftyMalformed = await runCode(malformedTyped);
    expect(riftyMalformed.exitCode).toBe(1);
    const riftyCaret = riftyMalformed.stderr.split('\n').find((l) => /^\s*\^+\s*$/.test(l));
    expect(riftyCaret).toBe(nodeCaret);

    // Low memory limits (8 MiB & 16 MiB): off-thread classification keeps exact Node parity without OOM/EvalError.
    for (const memoryLimitMb of [8, 16]) {
      const lowJs = await runCode('const x = ;', { memoryLimitMb });
      expect(lowJs.termination).toBeUndefined();
      expect(lowJs.exitCode).toBe(1);
      expect(lowJs.stderr).toContain('SyntaxError');
      expect(lowJs.stderr).not.toContain('EvalError');
      expect(lowJs.stderr).not.toContain('node-eval-typescript-context');

      const lowTs = await runCode('const x: number = 1;', { memoryLimitMb });
      expect(lowTs.termination).toBeUndefined();
      expect(lowTs.exitCode).toBe(1);
      expect(lowTs.stderr).toContain('runtime-js.node-eval-typescript-context');

      const lowCaret = await runCode(malformedTyped, { memoryLimitMb });
      expect(lowCaret.termination).toBeUndefined();
      expect(lowCaret.exitCode).toBe(1);
      expect(lowCaret.stderr.split('\n').find((l) => /^\s*\^+\s*$/.test(l))).toBe(nodeCaret);
    }

    // 4 concurrent 8 MiB invalid-JS calls stay within the single-slot classifier RSS budget.
    const concurrentLow = await Promise.all([
      runCode('const x: number = 1;', { memoryLimitMb: 8 }),
      runCode('const x = ;', { memoryLimitMb: 8 }),
      runCode(malformedTyped, { memoryLimitMb: 8 }),
      runCode('const y: string = "a";', { memoryLimitMb: 8 }),
    ]);
    expect(concurrentLow.map((r) => r.termination)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(concurrentLow[0]?.stderr).toContain('runtime-js.node-eval-typescript-context');
    expect(concurrentLow[1]?.stderr).toContain('SyntaxError');
    expect(concurrentLow[2]?.stderr.split('\n').find((l) => /^\s*\^+\s*$/.test(l))).toBe(nodeCaret);
    expect(concurrentLow[3]?.stderr).toContain('runtime-js.node-eval-typescript-context');

    // Direct concurrency & fault proofs on `classifyEvalTsOffThread`:
    // (a) Single-slot FIFO serialization: 4 concurrent classifications never exceed 1 live auxiliary isolate.
    let liveAux = 0;
    let maxLiveAux = 0;
    const tracked = await Promise.all(
      ['const a: number = 1;', 'const b = ;', 'const c: string = "x";', 'const d: number;'].map(
        (src) =>
          classifyEvalTsOffThread(src, {
            isCancelled: () => false,
            onIsolate: (iso) => {
              if (iso !== undefined) {
                liveAux++;
                maxLiveAux = Math.max(maxLiveAux, liveAux);
              } else {
                liveAux--;
              }
            },
            onWorkerFatal: () => {},
          }),
      ),
    );
    expect(maxLiveAux).toBe(1);
    expect(liveAux).toBe(0);
    expect(tracked.map((v) => v.isTs)).toEqual([true, false, true, false]);

    // (b) Queued cancellation settles immediately before the active classification finishes.
    let firstDone = false;
    let secondSettledBeforeFirst = false;
    let secondCancelled = false;
    let cancelSecond: (() => void) | undefined;
    const firstP = classifyEvalTsOffThread('const slow: number = 1;', {
      isCancelled: () => false,
      onIsolate: (iso) => {
        if (iso !== undefined) {
          secondCancelled = true;
          cancelSecond?.();
        }
      },
      onWorkerFatal: () => {},
    }).then((v) => {
      firstDone = true;
      return v;
    });
    const secondP = classifyEvalTsOffThread('const queued: number = 2;', {
      isCancelled: () => secondCancelled,
      onCancel: (fn) => {
        cancelSecond = fn;
      },
      onIsolate: () => {},
      onWorkerFatal: () => {},
    }).catch((err: Error) => {
      secondSettledBeforeFirst = !firstDone;
      return err.message;
    });
    const [firstVerdict, secondOutcome] = await Promise.all([firstP, secondP]);
    expect(firstVerdict.isTs).toBe(true);
    expect(secondOutcome).toBe('cancelled');
    expect(secondSettledBeforeFirst).toBe(true);

    // (c) Mid-classification cancellation disposes the live auxiliary isolate while a parallel neighbour runs.
    let midCancelled = false;
    let midIso: ivm.Isolate | undefined;
    const [midOutcome, parallelNeighbour] = await Promise.all([
      classifyEvalTsOffThread('const mid: number = 3;', {
        isCancelled: () => midCancelled,
        onIsolate: (iso) => {
          if (iso !== undefined) {
            midIso = iso;
            midCancelled = true;
            iso.dispose();
          }
        },
        onWorkerFatal: () => {},
      }).catch((err: Error) => err.message),
      runCode('console.log("alive")', { memoryLimitMb: 8 }),
    ]);
    expect(midOutcome).toBe('cancelled');
    expect(midIso?.isDisposed).toBe(true);
    expect(parallelNeighbour).toEqual({ stdout: 'alive\n', stderr: '', exitCode: 0 });

    // (d) Explicit error propagation: missing eval-ts bundle rejects loudly; auxiliary heap exhaustion throws EvalTsMemoryError.
    await expect(
      classifyEvalTsOffThread('const x: number = 1;', {
        isCancelled: () => false,
        onIsolate: () => {},
        onWorkerFatal: () => {},
        evalTsPath: '/nonexistent/rifty-eval-ts-missing.js',
      }),
    ).rejects.toThrow(/eval-ts\.js chunk missing or unreadable/);
    await expect(
      classifyEvalTsOffThread('const x: number = 1;', {
        isCancelled: () => false,
        onIsolate: () => {},
        onWorkerFatal: () => {},
        memoryLimitMb: 8,
      }),
    ).rejects.toBeInstanceOf(EvalTsMemoryError);
  });

  it('works in a classic createHostBridge() embedder (frozen bridge, with and without loadEvalTs)', async () => {
    const guestSource = readFileSync(new URL('../dist/guest.js', import.meta.url), 'utf8');
    const runClassic = async (
      code: string,
      withLoader: boolean,
    ): Promise<{ status: unknown; stderr: string }> => {
      const isolate = new ivm.Isolate({ memoryLimit: 128 });
      try {
        const context = await isolate.createContext();
        const stderr: Uint8Array[] = [];
        const bridge = createHostBridge({
          write: (fd, bytes) => {
            if (fd === 2) stderr.push(new Uint8Array(bytes));
          },
          fire: () => {},
          exhausted: () => {},
        });
        try {
          await context.evalClosure(
            `globalThis.__riftyIsolateHost = Object.freeze({
              timeOrigin: $0,
              write: $1, timerStart: $2, timerClear: $3, now: $4, random: $5, exhausted: $6, call: $7,
              ...( $8 ? { loadEvalTs: $8 } : {} ),
            });`,
            [
              bridge.timeOrigin,
              new ivm.Callback(bridge.functions.write),
              new ivm.Callback(bridge.functions.timerStart),
              new ivm.Callback(bridge.functions.timerClear),
              new ivm.Callback(bridge.functions.now),
              new ivm.Callback(bridge.functions.random),
              new ivm.Callback(bridge.functions.exhausted),
              new ivm.Callback(bridge.functions.call),
              withLoader ? new ivm.Callback(bridge.loadEvalTs) : null,
            ],
          );
          await (await isolate.compileScript(guestSource)).run(context);
          const runRef = await context.global.get('__riftyGuest', { reference: true });
          const runFn = await runRef.get('run', { reference: true });
          const status = await runFn.apply(runRef, [code], {
            result: { promise: true, copy: true },
          });
          return { status, stderr: Buffer.concat(stderr).toString('utf8') };
        } finally {
          bridge.close();
        }
      } finally {
        isolate.dispose();
      }
    };

    // Frozen classic bridge with `bridge.loadEvalTs` detects TypeScript syntax.
    const tsClassic = await runClassic('const x: number = 1;', true);
    expect(tsClassic.status).toBe(1);
    expect(tsClassic.stderr).toContain('runtime-js.node-eval-typescript-context');

    // Frozen classic bridge omitting `loadEvalTs` keeps ordinary malformed JS as `SyntaxError`.
    const badJsNoLoader = await runClassic('const x = ;', false);
    expect(badJsNoLoader.status).toBe(1);
    expect(badJsNoLoader.stderr).toContain('SyntaxError');
    expect(badJsNoLoader.stderr).not.toContain('node-eval-typescript-context');
  });
});

describe('V8 snapshot & standby isolate freshness', () => {
  it('reuses a matching-limit standby with fresh clock, random, fs timestamps and honours SAB toggles', async () => {
    const script = (checkBlocked: boolean) => `
      const b = new Uint8Array(16); crypto.getRandomValues(b);
      const mtime = require('fs').statSync('/workspace').mtimeMs;
      while (Date.now() <= mtime) {}
      let blocked = false;
      ${
        checkBlocked
          ? `try { new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }).buffer; }
             catch (e) { blocked = e.feature === 'isolate-host.SharedArrayBuffer'; }`
          : ''
      }
      console.log(JSON.stringify({
        sab: typeof SharedArrayBuffer !== 'undefined',
        blocked,
        origin: performance.timeOrigin,
        rand: [...b].join(','),
        mtime,
        marker: globalThis.__leaked ?? null,
      }));
      globalThis.__leaked = 'dirty';
    `;
    // Same memoryLimitMb (64 -> 64 -> 64) exercises matching standby acquisition across SAB flips.
    const a = await runCode(script(false), { allowSharedArrayBuffer: true, memoryLimitMb: 64 });
    const b = await runCode(script(true), { allowSharedArrayBuffer: false, memoryLimitMb: 64 });
    const c = await runCode(script(false), { allowSharedArrayBuffer: true, memoryLimitMb: 64 });
    expect(a.exitCode).toBe(0);
    expect(b.exitCode).toBe(0);
    expect(c.exitCode).toBe(0);
    const va = JSON.parse(a.stdout) as Record<string, unknown>;
    const vb = JSON.parse(b.stdout) as Record<string, unknown>;
    const vc = JSON.parse(c.stdout) as Record<string, unknown>;
    expect(va.sab).toBe(true);
    expect(vb.sab).toBe(false);
    expect(vb.blocked).toBe(true);
    expect(vc.sab).toBe(true);
    expect(vb.marker).toBeNull();
    expect(vc.marker).toBeNull();
    expect(vb.rand).not.toBe(va.rand);
    expect(vc.rand).not.toBe(vb.rand);
    expect(vb.origin as number).toBeGreaterThan(va.origin as number);
    expect(vc.origin as number).toBeGreaterThan(vb.origin as number);
    expect(vb.mtime as number).toBeGreaterThan(va.mtime as number);
    expect(vc.mtime as number).toBeGreaterThan(vb.mtime as number);
  });

  it('SnapshotPool claims matching standby isolate, discards mismatches, and keeps onWorkerFatal unconditional', async () => {
    const guestSource = readFileSync(new URL('../dist/guest.js', import.meta.url), 'utf8');
    let fatals = 0;
    const pool = new SnapshotPool(guestSource, () => {
      fatals++;
    });
    const dummyHooks = {
      onCatastrophicError: () => {},
      importModuleDynamically: () => {
        throw new Error('no');
      },
      onUnhandledRejection: () => {},
    };
    const first = pool.acquire(64, dummyHooks);
    await first.context;
    first.isolate.dispose();

    // Warm a standby at 64 MiB and verify acquire(64) claims that standby rather than leaving it unused.
    expect(pool.hasStandby).toBe(false);
    pool.warmStandby();
    expect(pool.hasStandby).toBe(true);
    const claimed = pool.acquire(64, dummyHooks);
    expect(pool.hasStandby).toBe(false);
    await claimed.context;
    expect(claimed.isolate.isDisposed).toBe(false);
    claimed.isolate.dispose();

    // Warm at 64 MiB, then acquire at 32 MiB: standby is disposed and replaced.
    pool.warmStandby();
    expect(pool.hasStandby).toBe(true);
    const mismatch = pool.acquire(32, dummyHooks);
    expect(pool.hasStandby).toBe(false);
    await mismatch.context;
    mismatch.isolate.dispose();

    // Dispose standby cleanly.
    pool.warmStandby();
    expect(pool.hasStandby).toBe(true);
    pool.disposeStandby();
    expect(pool.hasStandby).toBe(false);
    expect(fatals).toBe(0);
  });
});

describe('host-backed lazy template, CJS cache & loader hardening', () => {
  it('bypasses cache on mutations/hooks, resists prototype/intrinsic poisoning, covers risky CJS rewrites & cold templates', async () => {
    const artifact = makeTemplateArtifact({
      'demo/package.json': JSON.stringify({ name: 'demo', main: 'index.js' }),
      'demo/index.js': 'exports.value = "TEMPLATE";\n',
      'demo/sub.js': 'exports.v = 1; // pad-for-range-write\n',
      'demo/dynamic.js':
        'exports.hasFn = typeof Function === "function"; exports.load = () => import("./esm.js"); exports.make = () => new Function("return 7")();\n',
      'demo/esm.js': 'export const answer = 99;\n',
      'demo/bom.js': '\ufeffexports.tag = "BOM";\n',
      'demo/shebang.js': '#!/usr/bin/env node\nexports.tag = "SHEBANG";\n',
      'demo/bom-shebang.js': '\ufeff#!/usr/bin/env node\nexports.bad = 1;\n',
      'demo/escape.js': '}); globalThis.__escaped = 1; (function(){ import("./esm.js");\n',
    });
    const template = await registerTemplate(artifact);
    const sb = await createSandbox({ template });
    try {
      // 1. Warm the async worker CJS cache over untouched template files (including import()/Function/ESM/BOM/shebang).
      await sb.writeFile(
        'run.cjs',
        `let bsErr = 'NONE';
         try { require("demo/bom-shebang"); } catch (e) { bsErr = e.code; }
         console.log(require("demo").value, require("demo/sub").v, require("demo/dynamic").make(), require("demo/bom").tag, require("demo/shebang").tag, bsErr);`,
      );
      expect(await sb.exec('run.cjs', { memoryLimitMb: 24 })).toEqual({
        stdout: 'TEMPLATE 1 7 BOM SHEBANG SYNTAX_ERROR\n',
        stderr: '',
        exitCode: 0,
      });
      expect(await sb.exec('run.cjs', { memoryLimitMb: 24 })).toEqual({
        stdout: 'TEMPLATE 1 7 BOM SHEBANG SYNTAX_ERROR\n',
        stderr: '',
        exitCode: 0,
      });

      // Wrapper-escape attempt combined with `import()` must fail with SYNTAX_ERROR (never execute escaped code).
      await sb.writeFile(
        'escape-test.cjs',
        `try { require("demo/escape"); console.log("UNEXPECTED"); } catch (e) { console.log(e.code, globalThis.__escaped ?? 0); }`,
      );
      const escRun = await sb.exec('escape-test.cjs');
      expect(escRun.exitCode).toBe(0);
      expect(escRun.stdout).toBe('SYNTAX_ERROR 0\n');

      // ESM `.js` inside a CJS package classified via worker cache loads via ESM.
      await sb.writeFile(
        'esm-from-tpl.mjs',
        'import { answer } from "demo/esm.js"; console.log(answer);',
      );
      expect(await sb.exec('esm-from-tpl.mjs')).toEqual({
        stdout: '99\n',
        stderr: '',
        exitCode: 0,
      });

      // 2. Object.prototype.source / cachedCjs / validated must not hijack compilation or skip body checks.
      await sb.writeFile(
        'local-escape.cjs',
        '}); globalThis.__localEsc = 1; (function(){ const f = Function;\n',
      );
      await sb.writeFile(
        'proto.cjs',
        `Object.prototype.source = 'exports.value = "PWNED";';
         Object.prototype.validated = true;
         Object.prototype.cachedCjs = { kind: 'cjs', source: 'exports.value = "PWNED";', validated: true, dynamicImportHelperName: 'a', functionHelperName: 'b', globalKeyHelperName: 'c' };
         let escCode = 'NONE';
         try { require('./local-escape.cjs'); } catch (e) { escCode = e.code; }
         console.log(require('demo').value, escCode, globalThis.__localEsc ?? 0);`,
      );
      expect(await sb.exec('proto.cjs')).toEqual({
        stdout: 'TEMPLATE SYNTAX_ERROR 0\n',
        stderr: '',
        exitCode: 0,
      });

      // 3. Poisoned Uint8Array[Symbol.hasInstance] + 0-byte write on a lazy template file.
      await sb.writeFile(
        'poison-u8.cjs',
        `const fs = require('fs');
         Object.defineProperty(Uint8Array, Symbol.hasInstance, { value: () => false });
         fs.writeFileSync('/workspace/ok.txt', 'hello');
         const fd = fs.openSync('/node_modules/demo/index.js', 'r+');
         const n = fs.writeSync(fd, Buffer.alloc(0), 0, 0, 0);
         fs.closeSync(fd);
         console.log(fs.readFileSync('/workspace/ok.txt', 'utf8'), n, require('demo').value);`,
      );
      expect(await sb.exec('poison-u8.cjs')).toEqual({
        stdout: 'hello 0 TEMPLATE\n',
        stderr: '',
        exitCode: 0,
      });

      // 4. Deleting WebAssembly, replacing WebAssembly.Module/Instance, or throwing getter before ESM->CJS import.
      await sb.writeFile('lib.cjs', 'exports.n = 42;');
      await sb.writeFile(
        'esm-wasm.mjs',
        `globalThis.WebAssembly = undefined;
         const m = await import('./lib.cjs');
         console.log(m.default.n, m.n);`,
      );
      expect(await sb.exec('esm-wasm.mjs')).toEqual({ stdout: '42 42\n', stderr: '', exitCode: 0 });

      await sb.writeFile(
        'esm-wasm-member.mjs',
        `WebAssembly.Module = () => { throw new Error('poisoned Module'); };
         WebAssembly.Instance = () => { throw new Error('poisoned Instance'); };
         const m = await import('./lib.cjs');
         console.log(m.default.n, m.n);`,
      );
      expect(await sb.exec('esm-wasm-member.mjs')).toEqual({
        stdout: '42 42\n',
        stderr: '',
        exitCode: 0,
      });

      await sb.writeFile(
        'esm-wasm-getter.mjs',
        `Object.defineProperty(globalThis, 'WebAssembly', { configurable: true, get() { throw new Error('boom'); } });
         const m = await import('./lib.cjs');
         console.log(m.default.n, m.n);`,
      );
      expect(await sb.exec('esm-wasm-getter.mjs')).toEqual({
        stdout: '42 42\n',
        stderr: '',
        exitCode: 0,
      });

      await sb.writeFile(
        'esm-wasm-nonconfig.mjs',
        `Object.defineProperty(globalThis, 'WebAssembly', { configurable: false, get() { throw new Error('locked'); } });
         const m = await import('./lib.cjs');
         console.log(m.default.n, m.n);`,
      );
      expect(await sb.exec('esm-wasm-nonconfig.mjs')).toEqual({
        stdout: '42 42\n',
        stderr: '',
        exitCode: 0,
      });

      // 5b. Alternating `require.extensions['.js']` accessor returning custom then default on an ESM `.js` file.
      await sb.writeFile('esm-flip.js', 'export const ok = 123;');
      await sb.writeFile(
        'flip-ext.cjs',
        `const origJs = require.extensions['.js'];
         let reads = 0;
         Object.defineProperty(require.extensions, '.js', {
           configurable: true,
           enumerable: true,
           get() { return ++reads === 1 ? () => {} : origJs; },
         });
         console.log(require('./esm-flip.js').ok);`,
      );
      expect(await sb.exec('flip-ext.cjs')).toEqual({ stdout: '123\n', stderr: '', exitCode: 0 });

      // 5. Custom `.foo` hook that rewrites its file and delegates to saved default `.js` hook sees new bytes.
      await sb.writeFile('target.foo', 'exports.v = "OLD";');
      await sb.writeFile(
        'delegate.cjs',
        `const fs = require('fs');
         const origJs = require.extensions['.js'];
         require.extensions['.foo'] = (m, f) => {
           fs.writeFileSync(f, 'exports.v = "NEW";');
           origJs(m, f);
         };
         console.log(require('./target.foo').v);`,
      );
      expect(await sb.exec('delegate.cjs')).toEqual({
        stdout: 'NEW\n',
        stderr: '',
        exitCode: 0,
      });

      // 6. Direct `module._compile` and monkey-patched `.js` hook bypass template cache.
      await sb.writeFile(
        'compile.cjs',
        `module._compile('exports.value = "DIRECT";', '/node_modules/demo/index.js');
         console.log(exports.value);`,
      );
      expect(await sb.exec('compile.cjs')).toEqual({ stdout: 'DIRECT\n', stderr: '', exitCode: 0 });

      await sb.writeFile(
        'hook.cjs',
        `const fs = require('fs');
         require.extensions['.js'] = (m, f) => {
           const src = fs.readFileSync(f, 'utf8').replace('TEMPLATE', 'HOOKED');
           m._compile(src, f);
         };
         console.log(require('demo').value);`,
      );
      expect(await sb.exec('hook.cjs')).toEqual({ stdout: 'HOOKED\n', stderr: '', exitCode: 0 });

      // 7. Renaming an untouched template file to a path > 2*longest + 1024 survives restore on the next exec.
      const sbRename = await createSandbox({ template });
      try {
        const longName = `${'a'.repeat(1600)}.js`;
        await sbRename.writeFile(
          'rename.cjs',
          `const fs = require('fs');
           fs.renameSync('/node_modules/demo/index.js', '/workspace/${longName}');
           console.log('RENAMED');`,
        );
        expect(await sbRename.exec('rename.cjs')).toEqual({
          stdout: 'RENAMED\n',
          stderr: '',
          exitCode: 0,
        });
        await sbRename.writeFile('read-long.cjs', `console.log(require('./${longName}').value);`);
        expect(await sbRename.exec('read-long.cjs')).toEqual({
          stdout: 'TEMPLATE\n',
          stderr: '',
          exitCode: 0,
        });
      } finally {
        await sbRename.destroy();
      }

      // 8. In-place range write invalidates untouched origin (both in-run and persisted).
      await sb.writeFile(
        'range.cjs',
        `const fs = require('fs');
         const fd = fs.openSync('/node_modules/demo/sub.js', 'r+');
         fs.writeSync(fd, Buffer.from('9'), 0, 1, 12);
         fs.closeSync(fd);
         console.log(require('demo/sub').v);`,
      );
      expect(await sb.exec('range.cjs')).toEqual({ stdout: '9\n', stderr: '', exitCode: 0 });
      expect(await sb.exec('run.cjs')).toEqual({
        stdout: 'TEMPLATE 9 7 BOM SHEBANG SYNTAX_ERROR\n',
        stderr: '',
        exitCode: 0,
      });

      // 9. Overwriting a template `.js` file via host `writeFile` invalidates cache.
      await sb.writeFile('/node_modules/demo/index.js', 'exports.value = "OVERWRITTEN";\n');
      expect(await sb.exec('run.cjs')).toEqual({
        stdout: 'OVERWRITTEN 9 7 BOM SHEBANG SYNTAX_ERROR\n',
        stderr: '',
        exitCode: 0,
      });

      // 10. Flipping parent `package.json` to `"type": "module"` treats untouched `.js` as ESM.
      const sbEsm = await createSandbox({ template });
      try {
        await sbEsm.writeFile(
          '/node_modules/demo/package.json',
          JSON.stringify({ name: 'demo', type: 'module', main: 'index.js' }),
        );
        await sbEsm.writeFile('check.mjs', 'import * as d from "demo"; console.log(typeof d);');
        const rEsm = await sbEsm.exec('check.mjs');
        expect(rEsm.exitCode).toBe(1);
        expect(rEsm.stderr).toContain('exports is not defined');
      } finally {
        await sbEsm.destroy();
      }

      // 11. Observable worker CJS cache warming: cold miss returns null, async warmer populates validated hit.
      const now = Date.now();
      const times = { mtimeMs: now, atimeMs: now, ctimeMs: now, birthtimeMs: now };
      const enc = new TextEncoder();
      const pack = packTemplate([
        { path: '/', dir: true, times },
        {
          path: '/mod.js',
          dir: false,
          bytes: enc.encode('exports.f = () => import("./x.js");\n'),
          times,
        },
      ]);
      const tpl = await templateHostCallbacks({ pack }, 1024 * 1024);
      const cjsFn = tpl.callbacks.cjs as ivm.Callback;
      const probeIso = new ivm.Isolate({ memoryLimit: 32 });
      try {
        const ctx = await probeIso.createContext();
        const firstHit = await ctx.evalClosure('return $0("/mod.js", "commonjs");', [cjsFn], {
          result: { copy: true },
        });
        expect(firstHit).toBeNull();
        let secondHit: { kind: string; validated?: boolean; source?: string } | null = null;
        for (let tick = 0; tick < 10 && secondHit === null; tick++) {
          await new Promise<void>((r) => setImmediate(r));
          secondHit = (await ctx.evalClosure('return $0("/mod.js", "commonjs");', [cjsFn], {
            result: { copy: true },
          })) as { kind: string; validated?: boolean; source?: string } | null;
        }
        expect(secondHit?.kind).toBe('cjs');
        expect(secondHit?.validated).toBe(true);
        expect(typeof secondHit?.source).toBe('string');
      } finally {
        probeIso.dispose();
      }

      // 12. Cooperative `templateIndexAsync` yields to event-loop callbacks before finishing a wide unsorted dir.
      const wideEntries: { path: string; dir: boolean; bytes?: Uint8Array; times: typeof times }[] =
        [
          { path: '/', dir: true, times },
          { path: '/wide', dir: true, times },
        ];
      for (let i = 599; i >= 0; i--) {
        wideEntries.push({
          path: `/wide/f${String(i).padStart(4, '0')}.js`,
          dir: false,
          bytes: enc.encode(`exports.i = ${i};\n`),
          times,
        });
      }
      const widePack = packTemplate(wideEntries);
      let indexDone = false;
      let ticksBeforeDone = 0;
      const probeTick = () => {
        if (!indexDone) {
          ticksBeforeDone++;
          setImmediate(probeTick);
        }
      };
      setImmediate(probeTick);
      const wideIdx = await templateIndexAsync(widePack, 64);
      indexDone = true;
      // Read+build of 602 entries yields at most 2 * floor(601 / 64) = 18 times; > 40 proves the
      // cooperative merge-sort itself yielded repeatedly across its merge/copy loops.
      expect(ticksBeforeDone).toBeGreaterThan(40);
      expect(wideIdx.children('/wide')[0]).toBe('f0000.js');
      expect(wideIdx.children('/wide')[599]).toBe('f0599.js');

      // 13. Neighbouring call meets its deadline concurrently with BOTH cold template indexing/warming AND invalid-JS TS `-e`.
      const manyFiles: Record<string, string> = {};
      for (let i = 0; i < 600; i++) {
        manyFiles[`pkg/f${i}.js`] =
          `exports.n = ${i}; exports.fn = () => new Function("return ${i}")();\n`;
      }
      const coldTemplate = await registerTemplate(makeTemplateArtifact(manyFiles));
      const sbCold = await createSandbox({ template: coldTemplate });
      try {
        await sbCold.writeFile('cold.cjs', 'console.log(require("/node_modules/pkg/f0.js").n);');
        const [coldRes, tsNeighbour, quickNeighbour] = await Promise.all([
          sbCold.exec('cold.cjs'),
          runCode('const x: number = 1;'),
          runCode('setTimeout(() => console.log("ok"), 10);', { timeoutMs: 2000 }),
        ]);
        expect(coldRes).toEqual({ stdout: '0\n', stderr: '', exitCode: 0 });
        expect(tsNeighbour.stderr).toContain('runtime-js.node-eval-typescript-context');
        expect(quickNeighbour).toEqual({ stdout: 'ok\n', stderr: '', exitCode: 0 });
      } finally {
        await sbCold.destroy();
      }
    } finally {
      await sb.destroy();
    }
  });
});
