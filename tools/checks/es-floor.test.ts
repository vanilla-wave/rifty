import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync, transformSync } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleViolations, checkBundleRoots } from './es-floor.mjs';

const scratch: string[] = [];
afterEach(() => {
  for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const violations = (source: string) => bundleViolations('worker.js', source);

describe('shipped ES2022 floor', () => {
  it.each([
    ['Object.groupBy(items, key)', 'Object.groupBy'],
    ['Object["groupBy"](items, key)', 'Object.groupBy'],
    ['const group = Object.groupBy; group(items, key)', 'Object.groupBy'],
    ['globalThis.Object.groupBy(items, key)', 'Object.groupBy'],
    ['const { groupBy: group } = Object; group(items, key)', 'Object.groupBy'],
    ['Promise.withResolvers()', 'Promise.withResolvers'],
    ['Array.fromAsync(source)', 'Array.fromAsync'],
    ['items.toSorted(compare)', 'toSorted'],
    ['items["toSorted"]()', 'toSorted'],
    ['items?.toReversed()', 'toReversed'],
    ['items.toSpliced(1, 2)', 'toSpliced'],
    ['items.findLast(predicate)', 'findLast'],
    ['items.findLastIndex(predicate)', 'findLastIndex'],
    ['[1, 2].with(0, 3)', 'with'],
    ['new Uint8Array(2).with(0, 3)', 'with'],
    ['const items = [1, 2]; items.with(0, 3)', 'with'],
    ['Array.from(source).with(0, 3)', 'with'],
    ['items.map(f).with(0, 3)', 'with'],
    ['unknown.with(0, 3)', 'with'],
    ['new RegExp("x", "v")', 'RegExp v'],
    ['Symbol.dispose', 'Symbol.dispose'],
    ['Symbol["dispose"]', 'Symbol.dispose'],
    ['self.Symbol.dispose', 'Symbol.dispose'],
    ['window.Symbol.dispose', 'Symbol.dispose'],
    ['const { dispose } = Symbol; obj[dispose]()', 'Symbol.dispose'],
    ['class C { [Symbol.dispose]() { return this.dispose(); } }', 'Symbol.dispose'],
    ['Symbol.asyncDispose', 'Symbol.asyncDispose'],
    ['Symbol["asyncDispose"]', 'Symbol.asyncDispose'],
    ['self.Symbol.asyncDispose', 'Symbol.asyncDispose'],
    ['window.Symbol.asyncDispose', 'Symbol.asyncDispose'],
    ['const { asyncDispose } = Symbol; obj[asyncDispose]()', 'Symbol.asyncDispose'],
    ['self.Promise.withResolvers()', 'Promise.withResolvers'],
    ['window.Promise.withResolvers()', 'Promise.withResolvers'],
    ['AbortSignal.any([a, b])', 'AbortSignal.any'],
    ['AbortSignal["any"]([a, b])', 'AbortSignal.any'],
    ['self.AbortSignal.any([a, b])', 'AbortSignal.any'],
    ['window.AbortSignal.any([a, b])', 'AbortSignal.any'],
    ['const { any } = AbortSignal; any([a, b])', 'AbortSignal.any'],
  ])('rejects %s with file and builtin', (source, builtin) => {
    expect(violations(source).join('\n')).toContain('worker.js:1:');
    expect(violations(source).join('\n')).toContain(builtin);
  });

  it.each([
    ['Array.prototype.toSorted.call(items, compare)', 'toSorted'],
    ['Array.prototype["toSorted"].apply(items, [compare])', 'toSorted'],
    ['const sort = Array.prototype.toSorted; sort.call(items)', 'toSorted'],
    ['const sort = items.toSorted; sort.call(items)', 'toSorted'],
    ['const { toSorted: sort } = Array.prototype; sort.call(items)', 'toSorted'],
    ['let sort; ({ toSorted: sort } = Array.prototype); sort.call(items)', 'toSorted'],
    ['const { prototype: { toSorted: sort } } = Array; sort.call(items)', 'toSorted'],
    ['Array.prototype.toReversed.call(items)', 'toReversed'],
    ['const reverse = items.toReversed.bind(items); reverse()', 'toReversed'],
    ['const { toSpliced } = items; toSpliced.call(items, 1)', 'toSpliced'],
    ['Array.prototype.findLast.call(items, predicate)', 'findLast'],
    ['const { findLastIndex: last } = items; last.call(items, predicate)', 'findLastIndex'],
    ['const replace = Uint8Array.prototype.with; replace.call(items, 0, 1)', 'with'],
    ['const { with: replace } = items; replace.call(items, 0, 1)', 'with'],
    ['const { withResolvers: make } = Promise; make()', 'Promise.withResolvers'],
    ['const { fromAsync: make } = Array; make(source)', 'Array.fromAsync'],
  ])('rejects indirect builtin access: %s', (source, builtin) => {
    expect(violations(source).join('\n')).toContain(builtin);
  });

  it.each([
    ['Iterator.from(items).toArray()', 'Iterator.from'],
    ['const from = Iterator.from; from(items)', 'Iterator.from'],
    ['const { from } = Iterator; from(items)', 'Iterator.from'],
    ['globalThis.Iterator.from(items)', 'Iterator.from'],
    ['Iterator.prototype.map.call(iterator, f)', 'Iterator.prototype.map'],
    ['new ArrayBuffer(8).transfer()', 'ArrayBuffer.prototype.transfer'],
    ['ArrayBuffer.prototype.transfer.call(buffer)', 'ArrayBuffer.prototype.transfer'],
    [
      'const transfer = ArrayBuffer.prototype.transfer; transfer.call(buffer)',
      'ArrayBuffer.prototype.transfer',
    ],
    [
      'const { transfer } = ArrayBuffer.prototype; transfer.call(buffer)',
      'ArrayBuffer.prototype.transfer',
    ],
    ['new ArrayBuffer(8, { maxByteLength: 16 }).resize(16)', 'ArrayBuffer.prototype.resize'],
    ['ArrayBuffer.prototype.resize.call(buffer, 16)', 'ArrayBuffer.prototype.resize'],
    [
      'new SharedArrayBuffer(8, { maxByteLength: 16 }).grow(16)',
      'SharedArrayBuffer.prototype.grow',
    ],
    ['SharedArrayBuffer.prototype.grow.call(buffer, 16)', 'SharedArrayBuffer.prototype.grow'],
    [
      'const { prototype: { transfer } } = ArrayBuffer; transfer.call(buffer)',
      'ArrayBuffer.prototype.transfer',
    ],
    [
      'const { prototype: { getFloat16 } } = DataView; getFloat16.call(view, 0)',
      'DataView.prototype.getFloat16',
    ],
    ['const { Object: { groupBy } } = globalThis; groupBy(items, key)', 'Object.groupBy'],
    ['new Float16Array(4)', 'Float16Array'],
    ['Float16Array.from(values)', 'Float16Array.from'],
    ['DataView.prototype.getFloat16.call(view, 0)', 'DataView.prototype.getFloat16'],
    [
      'const get = DataView.prototype.getFloat16; get.call(view, 0)',
      'DataView.prototype.getFloat16',
    ],
    [
      'const { setFloat16 } = DataView.prototype; setFloat16.call(view, 0, 1)',
      'DataView.prototype.setFloat16',
    ],
    ['new DataView(buffer).setFloat16(0, 1)', 'DataView.prototype.setFloat16'],
  ])('rejects post-floor intrinsic: %s', (source, builtin) => {
    expect(violations(source).join('\n')).toContain(builtin);
  });

  it('preserves pre-floor Array, WebAssembly memory and own iterator methods', () => {
    expect(
      violations(`
      Array.from(items).map(f);
      new Uint16Array(4).map(f);
      new WebAssembly.Memory({ initial: 1 }).grow(1);
      memory.grow(1); terminal.resize(80, 24); port.transfer(value);
      iterator.map(f); iterator.from(items);
    `),
    ).toEqual([]);
  });

  it('rejects the real emitted ES2022 prototype-call regression', () => {
    const directory = mkdtempSync(join(tmpdir(), 'rifty-es-floor-'));
    scratch.push(directory);
    const emitted = transformSync(
      'const files=[{path:"/b"},{path:"/a"}]; globalThis.result=Array.prototype.toSorted.call(files, (a,b)=>a.path.localeCompare(b.path));',
      { target: 'es2022', minify: true },
    ).code;
    writeFileSync(join(directory, 'worker.js'), emitted);
    expect(checkBundleRoots([directory]).errors.join('\n')).toContain('toSorted');
  });

  it.each(['/x/v', 'using resource = acquire();', 'import x from "x" with { type: "json" };'])(
    'rejects post-ES2022 syntax: %s',
    (source) => {
      expect(violations(source).join('\n')).toContain('ES2022 syntax');
    },
  );

  it('still rejects Set union on a non-this receiver', () => {
    expect(violations('new Set([1]).union(other); left.union(right);').join('\n')).toContain(
      'union',
    );
    expect(
      violations('class Tags extends Set { merge(other) { return this.union(other); } }').join(
        '\n',
      ),
    ).toContain('union');
  });

  it('accepts ES2022 syntax, library name tables and own with methods', () => {
    expect(
      violations(`
      class X { #value = 1; static { this.version = 1; } }
      const names = { es2024: ['withResolvers', 'groupBy'] };
      const own = { with(value) { return value; } };
      own.with({ path: '/app' });
      semver.with({ prerelease: '0' });
      textChanges.ChangeTracker.with({ host, formatContext, preferences }, callback);
      
      this.getBracketPairsInRange(range).findLast(predicate);
      class Compiler { union(branches) { return branches; } emit(node) { return this.union(node.anyOf); } }
      const copy = [...items].sort(compare); copy.at(-1);
      request.with = importAttributes;
      typeof uri.with === 'function';
      callback({ path: request.path, namespace: request.namespace, pluginData, with: request.with });
    `),
    ).toEqual([]);
  });

  it('binds ambiguous Monaco own methods to the version and exact original expression', () => {
    const generated = 'p.with(void 0, column);';
    const original = 'position.with(undefined, idx + 1);';
    const map = (source: string, content = original) =>
      JSON.stringify({
        version: 3,
        sources: [source],
        sourcesContent: [content],
        names: [],
        mappings: 'AAAA',
      });
    const origin =
      'node_modules/monaco-editor@0.52.2/node_modules/monaco-editor/esm/vs/editor/common/cursor/cursorDeleteOperations.js';
    expect(bundleViolations('worker.js', generated, () => map(origin))).toEqual([]);
    expect(violations(generated).join('\n')).toContain('with');
    expect(bundleViolations('worker.js', generated, () => map('src/app.js')).join('\n')).toContain(
      'with',
    );
    expect(
      bundleViolations('worker.js', generated, () => map(origin, 'array.with(0, 1)')).join('\n'),
    ).toContain('with');
  });

  it.each([
    'Atomics.waitAsync(words, 0, 0)',
    'globalThis.Atomics.waitAsync(words, 0, 0)',
    'const native = Atomics; native.waitAsync(words, 0, 0)',
    'if (true) { var native = Atomics; } native.waitAsync(words, 0, 0)',
    'let native; native = Atomics; native.waitAsync(words, 0, 0)',
    'const { Atomics: native } = globalThis; native.waitAsync(words, 0, 0)',
    'const wait = Atomics.waitAsync; wait(words, 0, 0)',
    'const { waitAsync: wait } = Atomics; wait(words, 0, 0)',
    'Atomics.waitAsync.call(Atomics, words, 0, 0)',
    'if (typeof Atomics.waitAsync !== "function") Atomics.waitAsync(words, 0, 0)',
    'if (typeof unrelated === "function") Atomics.waitAsync(words, 0, 0)',
    'const wait = Atomics.waitAsync; try { throw unrelated; } catch (wait) { if (typeof wait === "function") Atomics.waitAsync(words, 0, 0); }',
  ])('rejects unguarded waitAsync: %s', (source) => {
    expect(violations(source).join('\n')).toContain('Atomics.waitAsync');
  });

  it.each([
    'typeof Atomics.waitAsync(words, 0, 0)',
    'typeof Atomics.waitAsync.call(Atomics, words, 0, 0)',
    'typeof Atomics.waitAsync.bind(Atomics)',
    'typeof Atomics.waitAsync.call',
    'typeof Atomics.waitAsync.name',
    'typeof (0, Atomics.waitAsync(words, 0, 0))',
    'const wait = Atomics.waitAsync; typeof wait(words, 0, 0)',
    'const native = Atomics; typeof native.waitAsync(words, 0, 0)',
  ])('does not mistake typeof an invocation for feature detection: %s', (source) => {
    expect(violations(source).join('\n')).toContain('Atomics.waitAsync');
  });

  it('binds a local waitAsync exception to its own positive feature check', () => {
    const source = 'if (typeof Atomics.waitAsync === "function") Atomics.waitAsync(words, 0, 0);';
    expect(violations(source)).toEqual([]);
    expect(
      violations(source.replace('typeof Atomics.waitAsync === "function"', 'true')).join('\n'),
    ).toContain('Atomics.waitAsync');
    expect(violations('typeof Atomics.waitAsync === "function"')).toEqual([]);
    expect(
      violations('typeof Atomics.waitAsync === "function" && Atomics.waitAsync(words, 0, 0)'),
    ).toEqual([]);
  });

  it('accepts captured stdio binding only while every use is feature-guarded', () => {
    const source = `const native = Atomics;
      const wait = native.waitAsync;
      const bound = typeof wait === 'function' ? wait.bind(native) : null;
      bound?.(words, 0, 0);`;
    expect(violations(source)).toEqual([]);
    expect(violations(source.replace("typeof wait === 'function'", 'true')).join('\n')).toContain(
      'Atomics.waitAsync',
    );
    expect(violations(`${source} wait(words, 0, 0);`).join('\n')).toContain('Atomics.waitAsync');
    // esbuild's minified bundle linker rewrites function-local `const` to single-init `let`.
    const minifiedLet = `function f(words){let n=Atomics,w=n.waitAsync,b=typeof w=="function"?w.bind(n):null;return b?.(words,0,0)}`;
    expect(violations(minifiedLet)).toEqual([]);
    const mutatedLet = `function f(words){let n=Atomics,w=n.waitAsync;({w}={w:()=>{}});let b=typeof w=="function"?w.bind(n):null;return b?.(words,0,0)}`;
    expect(violations(mutatedLet).join('\n')).toContain('Atomics.waitAsync');
  });

  it.each([
    'switch (1) { case 1: let C = globalThis.Float16Array; if (typeof C === "function") return new C(1); }',
    'for (let C = globalThis.Float16Array; typeof C === "function";) break;',
    '{ for (let C = globalThis.Float16Array; typeof C === "function";) break; if (typeof C === "function") return new globalThis.Float16Array(1); }',
  ])('rejects a guard on the outer parameter after a shadowing declaration: %s', (inner) => {
    const source = `function run(C) { ${inner}
      if (typeof C === "function") return new globalThis.Float16Array(1);
    } run(Uint8Array);`;
    expect(violations(source).join('\n')).toContain('Float16Array');
  });

  it.each([
    'for (let C = null; false;) break; C = Uint8Array;',
    'switch (1) { case 1: let C = null; } C = Uint8Array;',
    'switch (C = Uint8Array) { case 1: let C = null; }',
  ])('nested declaration cannot hide a write to the outer guard: %s', (shadow) => {
    expect(
      violations(`function run(){let C = globalThis.Float16Array;
      { ${shadow} }
      if (typeof C === "function") return new globalThis.Float16Array(1);
    } run();`).join('\n'),
    ).toContain('Float16Array');
  });

  it('preserves a real minified guard but rejects a nested guard on another binding', () => {
    const emitted = transformSync(
      'function poll(a) { const n = Atomics, w = n.waitAsync; return typeof w === "function" ? w.call(n,a,0,0) : null; }',
      { minify: true, target: 'es2022' },
    ).code;
    expect(violations(emitted)).toEqual([]);
    expect(
      violations(`function f(){let C=globalThis.Float16Array;
      {let C=Uint8Array; if(typeof C==='function') return new globalThis.Float16Array(1)}
    }`).join('\n'),
    ).toContain('Float16Array');
  });

  it('checks the real ring wrapper before and after removing its local guard', () => {
    const source = readFileSync('packages/kernel/src/ipc/sab-ring.ts', 'utf8');
    const emitted = transformSync(source, { loader: 'ts', target: 'es2022', minify: true }).code;
    expect(violations(emitted)).toEqual([]);
    const unguarded = emitted.replace(/if\(typeof [^;]+?throw new TypeError\([^;]+?;/, '');
    expect(unguarded).not.toBe(emitted);
    expect(violations(unguarded).join('\n')).toContain('Atomics.waitAsync');
  });

  it('requires a local capability check even inside a failure-reporting probe', () => {
    const source = `function probe(id, operation) {
      try { operation(); }
      catch (error) { globalThis.postMessage({ status: 'failed', error }); }
    }
    probe('shared-memory', () => Atomics.waitAsync(words, 0, 0));`;
    expect(violations(source).join('\n')).toContain('Atomics.waitAsync');
  });

  it('accepts a guarded callback without inferring anything about its runner', () => {
    const source = `run(() => {
      const native = Atomics;
      if (typeof native.waitAsync !== 'function') throw new TypeError('missing');
      return native.waitAsync(words, 0, 0);
    });`;
    expect(violations(source)).toEqual([]);
  });

  it.each([
    `let wait = () => ({ value: 'fallback' });
      if (typeof Atomics.waitAsync === 'function') wait = Atomics.waitAsync;
      if (typeof wait === 'function') Atomics.waitAsync(words, 0, 0);`,
    `const native = Atomics;
      try { throw { waitAsync: () => 1 }; }
      catch (native) { if (typeof native.waitAsync === 'function') Atomics.waitAsync(words, 0, 0); }`,
    `function run({ Atomics }) {
      if (typeof Atomics.waitAsync === 'function') globalThis.Atomics.waitAsync(words, 0, 0);
    } run({ Atomics: { waitAsync: () => 1 } });`,
  ])('does not grant native availability from an ambiguous or shadowed alias: %s', (source) => {
    expect(violations(source).join('\n')).toContain('Atomics.waitAsync');
  });

  it.each([
    `var native = Atomics;
      native.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 0);
      var native = {};`,
    `const native = Atomics; {
      const { native = { waitAsync: () => 1 } } = {};
      if (typeof native.waitAsync === 'function') Atomics.waitAsync(words, 0, 0);
    }`,
    `const native = Atomics; {
      const [native] = [{ waitAsync: () => 1 }];
      if (typeof native.waitAsync === 'function') Atomics.waitAsync(words, 0, 0);
    }`,
  ])('retains possible native bindings without borrowing outer shadow guarantees: %s', (source) => {
    expect(violations(source).join('\n')).toContain('Atomics.waitAsync');
    for (const minify of [false, true]) {
      const emitted = transformSync(source, { target: 'es2022', minify }).code;
      expect(violations(emitted).join('\n')).toContain('Atomics.waitAsync');
    }
  });

  it.each(['support-worker.ts', 'check-sandbox-support.ts'])(
    'requires the local native guard in real emitted %s',
    (entry) => {
      const emitted = buildSync({
        entryPoints: [`packages/workbench/src/support/${entry}`],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
      }).outputFiles[0].text;
      expect(violations(emitted)).toEqual([]);
      const withoutLocalGuard = emitted.replace(
        /if \(typeof atomics\.waitAsync !== "function"\) \{\s*throw new TypeError\("Atomics\.waitAsync is not a function"\);\s*\}/,
        '',
      );
      expect(withoutLocalGuard).not.toBe(emitted);
      expect(violations(withoutLocalGuard).join('\n')).toContain('Atomics.waitAsync');
    },
  );

  it('allows only the named guarded Atomics.waitAsync exception', () => {
    expect(
      violations('if (typeof Atomics.waitAsync === "function") Atomics.waitAsync(a, 0, 0);'),
    ).toEqual([]);
    expect(
      violations('if (typeof Object.groupBy === "function") Object.groupBy(a, f);').join('\n'),
    ).toContain('Object.groupBy');
  });

  it.each([
    ['nativeGetter(ArrayBuffer.prototype, "detached")', 'ArrayBuffer.prototype.detached'],
    [
      'Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "detached").get.call(b)',
      'ArrayBuffer.prototype.detached',
    ],
    [
      'const P = ArrayBuffer.prototype; const k = "detached"; read(P, k)',
      'ArrayBuffer.prototype.detached',
    ],
    ['Reflect.get(Object, `groupBy`)(items, key)', 'Object.groupBy'],
    ['Reflect.get(Array.prototype, "toSorted").call(items)', 'Array.prototype.toSorted'],
    ['new (Reflect.get(globalThis, "Iterator"))()', 'Iterator'],
    ['Reflect.get(Atomics, "waitAsync")(words, 0, 0)', 'Atomics.waitAsync'],
    // A wrapper may throw on absence before any presence check runs.
    [
      'const d = nativeGetter(ArrayBuffer.prototype, "detached"); if (d !== void 0) d.call(b)',
      'ArrayBuffer.prototype.detached',
    ],
    [
      'const t = Reflect.get(ArrayBuffer.prototype, "transfer"); t.call(b)',
      'ArrayBuffer.prototype.transfer',
    ],
    [
      'var t = Reflect.get(ArrayBuffer.prototype, "transfer"); t = f; if (t !== void 0) t.call(b)',
      'ArrayBuffer.prototype.transfer',
    ],
    [
      'const t = Reflect.get(ArrayBuffer.prototype, "transfer"); if (t !== null) t.call(b)',
      'ArrayBuffer.prototype.transfer',
    ],
    // %TypedArray%.prototype reached through getPrototypeOf, as node-ipc-advanced.ts does.
    [
      'const getPrototypeOf = Object.getPrototypeOf; const TA = getPrototypeOf(Uint8Array.prototype); getter(TA, "toSorted")',
      'TypedArray.prototype.toSorted',
    ],
    [
      'const TA = Reflect.getPrototypeOf(Float64Array.prototype); Object.getOwnPropertyDescriptor(TA, "toReversed").value',
      'TypedArray.prototype.toReversed',
    ],
    ['Reflect.get(Object.getPrototypeOf(Int8Array), "from")', null],
    // `.value` on an absent descriptor throws before any presence check.
    [
      'const t = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer").value; if (t !== undefined) t.call(b)',
      'ArrayBuffer.prototype.transfer',
    ],
    // Bundlers emit a top-level const as var: one assignment is still one value.
    ['var K = "detached"; ng(ArrayBuffer.prototype, K)', 'ArrayBuffer.prototype.detached'],
    ['let K = `detached`; ng(ArrayBuffer.prototype, K)', 'ArrayBuffer.prototype.detached'],
  ])('rejects a listed builtin reached by name: %s', (source, builtin) => {
    if (builtin === null) {
      expect(violations(source)).toEqual([]);
      return;
    }
    expect(violations(source).join('\n')).toContain(`${builtin} (by name)`);
  });

  it.each([
    'nativeGetter(ArrayBuffer.prototype, "byteLength")',
    'function read(target) { return Object.getOwnPropertyDescriptor(target, "detached"); }',
    'let k = "detached"; k = "byteLength"; read(ArrayBuffer.prototype, k)',
    'Reflect.get(Foo.prototype, "union")',
    'const t = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer")?.value; if (t !== undefined) t.call(b)',
    'const t = Reflect.get(ArrayBuffer.prototype, "transfer"); function f(b) { if (t === void 0) return b; return t.call(b); }',
    'const g = Reflect.get(ArrayBuffer.prototype, "detached"); const f = (b) => typeof g === "function" ? g.call(b) : 0',
    'if (typeof Atomics.waitAsync === "function") Reflect.get(Atomics, "waitAsync")(words, 0, 0)',
    // Presence tests and non-reads, like `in`.
    'Object.hasOwn(ArrayBuffer.prototype, "detached")',
    'Object.prototype.hasOwnProperty.call(ArrayBuffer.prototype, "detached")',
    'const has = Object.prototype.hasOwnProperty; has.call(ArrayBuffer.prototype, "transfer")',
    'Reflect.has(ArrayBuffer.prototype, "detached")',
    'Object.prototype.propertyIsEnumerable.call(ArrayBuffer.prototype, "detached")',
    'console.warn(ArrayBuffer.prototype, "transfer")',
    'var k = "detached"; k = "byteLength"; read(ArrayBuffer.prototype, k)',
  ])('accepts by-name reads that are pre-floor or presence-checked: %s', (source) => {
    expect(violations(source)).toEqual([]);
  });

  it('rejects the real port-ref install when it reads the Chrome 114 detached getter', () => {
    const bundle = (contents: string) =>
      buildSync({
        stdin: {
          contents,
          resolveDir: 'packages/runtime-js/src/internal',
          sourcefile: 'message-port-ref.ts',
          loader: 'ts',
        },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: true,
      }).outputFiles[0].text;
    const source = readFileSync('packages/runtime-js/src/internal/message-port-ref.ts', 'utf8');
    expect(violations(bundle(source))).toEqual([]);
    const mutant = source.replace(
      "nativeGetter(NativeArrayBuffer.prototype, 'byteLength')",
      "nativeGetter(NativeArrayBuffer.prototype, 'detached')",
    );
    expect(mutant).not.toBe(source);
    expect(violations(bundle(mutant)).join('\n')).toContain(
      'ArrayBuffer.prototype.detached (by name)',
    );
  });

  it('admits the real blob store transfer probe only while every use checks presence', () => {
    const source = readFileSync('packages/isolate-guest/src/guest/node-blob/byte-store.ts', 'utf8');
    const emitted = transformSync(source, { loader: 'ts', target: 'es2022' }).code;
    expect(violations(emitted)).toEqual([]);
    const unchecked = emitted.replace('if (transferBuffer !== void 0) {', 'if (true) {');
    expect(unchecked).not.toBe(emitted);
    expect(violations(unchecked).join('\n')).toContain('ArrayBuffer.prototype.transfer (by name)');
    const asserted = source.replace("'transfer')?.value", "'transfer')!.value");
    expect(asserted).not.toBe(source);
    const assertedEmitted = transformSync(asserted, { loader: 'ts', target: 'es2022' }).code;
    expect(violations(assertedEmitted).join('\n')).toContain(
      'ArrayBuffer.prototype.transfer (by name)',
    );
  });

  it('rejects a by-name post-floor key held in a bundled top-level const', () => {
    const emitted = buildSync({
      stdin: {
        contents:
          "const KEY = 'detached';\nexport const read = (ng: (o: object, k: string) => unknown) => ng(ArrayBuffer.prototype, KEY);",
        loader: 'ts',
      },
      bundle: true,
      write: false,
      format: 'esm',
      target: 'es2022',
    }).outputFiles[0].text;
    expect(emitted).toMatch(/var KEY = "detached"/);
    expect(violations(emitted).join('\n')).toContain('ArrayBuffer.prototype.detached (by name)');
  });

  it('checks the real advanced-IPC %TypedArray% getters before and after a post-floor key', () => {
    const source = readFileSync('packages/runtime-js/src/internal/node-ipc-advanced.ts', 'utf8');
    const emitted = transformSync(source, { loader: 'ts', target: 'es2022' }).code;
    expect(violations(emitted)).toEqual([]);
    const mutant = emitted.replace(
      'getter(TypedArrayPrototype, "buffer")',
      'getter(TypedArrayPrototype, "toSorted")',
    );
    expect(mutant).not.toBe(emitted);
    expect(violations(mutant).join('\n')).toContain('TypedArray.prototype.toSorted (by name)');
  });

  it('checks nested package and playground assets, ignoring maps and declarations', () => {
    const directory = mkdtempSync(join(tmpdir(), 'rifty-es-floor-'));
    scratch.push(directory);
    const packageRoot = join(directory, 'package-dist');
    const appRoot = join(directory, 'playground-dist');
    mkdirSync(join(packageRoot, 'assets'), { recursive: true });
    mkdirSync(appRoot);
    writeFileSync(join(packageRoot, 'assets', 'worker.js'), 'Object.groupBy(items, key);');
    writeFileSync(join(appRoot, 'index.js'), 'items.toSorted();');
    writeFileSync(join(appRoot, 'index.js.map'), 'invalid JavaScript');
    writeFileSync(join(appRoot, 'index.d.ts'), 'declare const x: string;');
    const result = checkBundleRoots([packageRoot, appRoot]);
    expect(result.files).toBe(2);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.join('\n')).toContain('assets/worker.js');
    expect(result.errors.join('\n')).toContain('playground-dist/index.js');
  });

  it('fails when a required build root is absent or contains no JavaScript', () => {
    const directory = mkdtempSync(join(tmpdir(), 'rifty-es-floor-'));
    scratch.push(directory);
    expect(checkBundleRoots([join(directory, 'absent')]).errors.join('\n')).toContain(
      'Missing build',
    );
    expect(checkBundleRoots([directory]).errors.join('\n')).toContain('No JavaScript');
  });

  it('rejects by-name Symbol.dispose, Symbol.asyncDispose, AbortSignal.any and accepts Object.hasOwn presence probes', () => {
    expect(violations('Reflect.get(Symbol, "dispose")').join('\n')).toContain(
      'Symbol.dispose (by name)',
    );
    expect(violations('Reflect.get(Symbol, "asyncDispose")').join('\n')).toContain(
      'Symbol.asyncDispose (by name)',
    );
    expect(violations('Reflect.get(AbortSignal, "any")').join('\n')).toContain(
      'AbortSignal.any (by name)',
    );
    expect(
      violations(`
        Object.hasOwn(Symbol, 'dispose');
        Object.hasOwn(Symbol, 'asyncDispose');
        Object.hasOwn(Promise, 'withResolvers');
      `),
    ).toEqual([]);
  });

  it('allows typeof probes on ES2022-owned post-floor members, rejects guarded calls and post-floor constructor members', () => {
    expect(
      violations(`
        typeof Symbol.dispose;
        typeof Symbol.asyncDispose;
        typeof Promise.withResolvers;
        typeof AbortSignal.any;
        typeof ArrayBuffer.prototype.detached;
        typeof Symbol?.dispose;
        typeof Symbol?.asyncDispose;
        typeof Promise?.withResolvers;
        typeof AbortSignal?.any;
        typeof ArrayBuffer.prototype?.detached;
      `),
    ).toEqual([]);
    // No data-flow guessing about guards: the guarded call still fails.
    expect(
      violations('typeof AbortSignal.any === "function" ? AbortSignal.any([a]) : null;').join('\n'),
    ).toContain('AbortSignal.any');
    expect(violations('typeof AbortSignal?.any([a]);').join('\n')).toContain('AbortSignal.any');
    // Post-floor constructors themselves throw ReferenceError on 108 if accessed via member.
    expect(violations('typeof Iterator.from;').join('\n')).toContain('Iterator.from');
    expect(violations('typeof Iterator?.from;').join('\n')).toContain('Iterator.from');
  });

  it('pins shipped quickjs-emscripten-core@0.32.0 and pi-ai@1.6.0 to exact package, version, bundle, and site', () => {
    const mapAt = (source: string, content: string, line = 1) =>
      JSON.stringify({
        version: 3,
        sources: [source],
        sourcesContent: [`${'\n'.repeat(line - 1)}${content}`],
        names: [],
        mappings: `AA${line === 1 ? 'AA' : 'CA'}`,
      });
    const qjsUsing =
      'var U = class { [Symbol.dispose]() { return this.dispose(); } }, S = Symbol.dispose ?? Symbol.for("Symbol.dispose");';
    const qjsCtxMem =
      'class Q { dispose() { return this.scope.dispose(); } [Symbol.dispose]() { return this.dispose(); } consumeJSCharPointer(p) { return p; } }';
    const qjsLifetimeOrigin =
      '../../../../node_modules/.pnpm/quickjs-emscripten-core@0.32.0/node_modules/quickjs-emscripten-core/src/lifetime.ts';
    const qjsContextOrigin =
      '../../../../node_modules/.pnpm/quickjs-emscripten-core@0.32.0/node_modules/quickjs-emscripten-core/src/context.ts';
    const qjsInput =
      'node_modules/.pnpm/quickjs-emscripten-core@0.32.0/node_modules/quickjs-emscripten-core/dist/chunk-V2S4ZYJR.mjs';

    // Exact playground shared worker chunk with exact chained sourcemap origins passes once per site.
    expect(
      bundleViolations(
        'apps/playground/dist/assets/chunk-ABC123.js',
        `${qjsUsing}\n${qjsCtxMem}`,
        () =>
          JSON.stringify({
            version: 3,
            sources: [qjsLifetimeOrigin, qjsContextOrigin],
            sourcesContent: [qjsUsing, qjsCtxMem],
            names: [],
            mappings: 'AAAA;ACAA',
          }),
      ),
    ).toEqual([]);

    // Old Vite per-worker bundle name or mismatched QuickJS source file is rejected.
    expect(
      bundleViolations(
        'apps/playground/dist/assets/quickjs-kernel-worker-host-abc.js',
        qjsUsing,
        () =>
          JSON.stringify({
            version: 3,
            sources: [qjsLifetimeOrigin],
            sourcesContent: [qjsUsing],
            names: [],
            mappings: 'AAAA',
          }),
      ).join('\n'),
    ).toContain('Symbol.dispose');
    expect(
      bundleViolations('apps/playground/dist/assets/chunk-ABC123.js', qjsCtxMem, () =>
        JSON.stringify({
          version: 3,
          sources: [qjsLifetimeOrigin],
          sourcesContent: [qjsCtxMem],
          names: [],
          mappings: 'AAAA',
        }),
      ).join('\n'),
    ).toContain('Symbol.dispose');

    // Exact workbench asset chunk with recorded .bundle-inputs.json passes once per site.
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-ABC.js',
        `${qjsUsing}\n${qjsCtxMem}`,
        () => null,
        () => [qjsInput],
      ),
    ).toEqual([]);

    // Wrong-colour mutants: product files without quickjs provenance are rejected even with identical AST.
    expect(bundleViolations('packages/io/dist/product.js', qjsUsing).join('\n')).toContain(
      'Symbol.dispose',
    );
    expect(bundleViolations('packages/io/dist/product.js', qjsCtxMem).join('\n')).toContain(
      'Symbol.dispose',
    );
    expect(
      bundleViolations(
        'packages/io/dist/product.js',
        'const d = Symbol.dispose ?? Symbol.for("Symbol.dispose");',
      ).join('\n'),
    ).toContain('Symbol.dispose');

    // Wrong quickjs version is rejected.
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-ABC.js',
        qjsUsing,
        () => null,
        () => [qjsInput.replace('@0.32.0/', '@0.32.1/')],
      ).join('\n'),
    ).toContain('Symbol.dispose');
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-ABC.js',
        qjsUsing,
        () => null,
        () => [qjsInput.replace('@0.32.0/', '@0.32.0-beta.1/')],
      ).join('\n'),
    ).toContain('Symbol.dispose');

    // Duplicate quickjs sites in the same bundle are rejected.
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-ABC.js',
        `${qjsUsing}\n${qjsUsing}`,
        () => null,
        () => [qjsInput],
      ).join('\n'),
    ).toContain('Symbol.dispose');

    // Exact pi-ai@1.6.0 site in AiChatPanel bundle passes at line 190 once.
    const piBundle = 'apps/playground/dist/assets/AiChatPanel-abc.js';
    const piOrigin =
      '../../../../node_modules/.pnpm/@earendil-works+pi-ai@1.6.0_peer/node_modules/@earendil-works/pi-ai/dist/models.js';
    const piExpr = 'AbortSignal.any([callerSignal, controller.signal])';
    const piLine190Map = (source: string, content: string) =>
      JSON.stringify({
        version: 3,
        sources: [source],
        sourcesContent: [`${'\n'.repeat(189)}${content}`],
        names: [],
        mappings: 'AA6LA',
      });
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        piLine190Map(piOrigin, piExpr),
      ),
    ).toEqual([]);
    // Version prefix mutants (1.6.0-beta.1, 1.6.00) are rejected.
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        piLine190Map(piOrigin.replace('@1.6.0_peer', '@1.6.0-beta.1'), piExpr),
      ).join('\n'),
    ).toContain('AbortSignal.any');
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        piLine190Map(piOrigin.replace('@1.6.0_peer', '@1.6.00'), piExpr),
      ).join('\n'),
    ).toContain('AbortSignal.any');
    // Wrong bundle, wrong source, wrong line, wrong call text, or duplicate occurrence are rejected.
    expect(
      bundleViolations(
        'apps/playground/dist/assets/other.js',
        'AbortSignal.any([s,l.signal]);',
        () => piLine190Map(piOrigin, piExpr),
      ).join('\n'),
    ).toContain('AbortSignal.any');
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        mapAt(piOrigin, piExpr, 1),
      ).join('\n'),
    ).toContain('AbortSignal.any');
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        piLine190Map('src/app.js', piExpr),
      ).join('\n'),
    ).toContain('AbortSignal.any');
    expect(
      bundleViolations(piBundle, 'AbortSignal.any([s,l.signal]);', () =>
        piLine190Map(piOrigin, 'AbortSignal.any([other])'),
      ).join('\n'),
    ).toContain('AbortSignal.any');
  });

  it('pins the one node-primordials.ts seed site narrowly and rejects extra or foreign reads', () => {
    const emitted = transformSync(
      readFileSync('packages/io/src/primordials/node-primordials.ts', 'utf8'),
      { loader: 'ts', target: 'es2022' },
    ).code;
    // Accepted at its own source path.
    expect(bundleViolations('packages/io/src/primordials/node-primordials.ts', emitted)).toEqual(
      [],
    );
    // Rejected in an unrelated file with no node-primordials provenance.
    expect(bundleViolations('packages/io/dist/unrelated.js', emitted).join('\n')).toContain(
      'Symbol.dispose',
    );
    // An extra bare read in node-primordials.ts outside the pinned seed calls is rejected.
    expect(
      bundleViolations(
        'packages/io/src/primordials/node-primordials.ts',
        `${emitted}\nconst leak = Symbol.dispose;`,
      ).join('\n'),
    ).toContain('Symbol.dispose');
  });

  it.each([
    "Object.defineProperty(Symbol, 'dispose', { value: 'wrong', writable: true, enumerable: true, configurable: true })",
    "p.ObjectDefineProperty(Symbol, 'dispose', { __proto__: null, value: p.SymbolDispose, writable: true, enumerable: false, configurable: false })",
    "p.ObjectDefineProperty(Symbol, 'dispose', { __proto__: null, value: p.SymbolAsyncDispose, writable: false, enumerable: false, configurable: false })",
    "foreign(Symbol, 'dispose', { __proto__: null, value: p.SymbolDispose, writable: false, enumerable: false, configurable: false })",
    "p.ObjectDefineProperty(Symbol, 'dispose', { __proto__: null, value: p.SymbolDispose, writable: false, enumerable: false, configurable: false, ...extra })",
  ])('rejects an impostor in a chunk containing the installer: %s', (code) => {
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-XYZ.js',
        code,
        () => null,
        () => ['packages/runtime-js/src/internal/symbol-dispose-polyfill.ts'],
      ).join('\n'),
    ).toContain('Symbol.dispose');
  });

  it('pins the one symbol-dispose-polyfill.ts install site narrowly and rejects extra or foreign writes', () => {
    const emitted = transformSync(
      readFileSync('packages/runtime-js/src/internal/symbol-dispose-polyfill.ts', 'utf8'),
      { loader: 'ts', target: 'es2022' },
    ).code;
    const minified = transformSync(
      readFileSync('packages/runtime-js/src/internal/symbol-dispose-polyfill.ts', 'utf8'),
      { loader: 'ts', target: 'es2022', minify: true },
    ).code;
    const polyfillPath = 'packages/runtime-js/src/internal/symbol-dispose-polyfill.ts';
    // Accepted at its own source path (both unminified and minified).
    expect(bundleViolations(polyfillPath, emitted)).toEqual([]);
    expect(bundleViolations(polyfillPath, minified)).toEqual([]);
    // Accepted inside a workbench asset bundle that lists the polyfill input.
    expect(
      bundleViolations(
        'packages/workbench/dist/assets/chunk-XYZ.js',
        minified,
        () => null,
        () => [polyfillPath],
      ),
    ).toEqual([]);
    // Rejected in an unrelated file with no symbol-dispose-polyfill provenance.
    expect(bundleViolations('packages/runtime-js/dist/unrelated.js', emitted).join('\n')).toContain(
      'Symbol.dispose',
    );
    // Each write must pass alone so this fails if the per-slot guard disappears.
    const install =
      "p.ObjectDefineProperty(Symbol, 'dispose', { __proto__: null, value: p.SymbolDispose, writable: false, enumerable: false, configurable: false });";
    expect(bundleViolations(polyfillPath, install)).toEqual([]);
    expect(bundleViolations(polyfillPath, install + install).join('\n')).toContain(
      'Symbol.dispose',
    );
    // An extra bare read in symbol-dispose-polyfill.ts outside the pinned calls is rejected.
    expect(
      bundleViolations(polyfillPath, `${emitted}\nconst leak = Symbol.dispose;`).join('\n'),
    ).toContain('Symbol.dispose');
  });

  it.each([
    'packages/runtime-js/src/builtins/fs.ts',
    'packages/runtime-js/src/builtins/fs-filehandle.ts',
  ])('accepts real emitted %s with no bare post-ES2022 reads', (file) => {
    const emitted = transformSync(readFileSync(file, 'utf8'), {
      loader: 'ts',
      target: 'es2022',
    }).code;
    expect(violations(emitted)).toEqual([]);
  });
});
