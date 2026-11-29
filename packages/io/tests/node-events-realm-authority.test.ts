/**
 * The realm-wide authority (PR #482 review round 2, S5): two bundles' io copies evaluated into one
 * realm — the production Workbench's kernel-worker realm loads its host bundle and the program's
 * entry bundle, each with its own `@riftydev/io` — share Node's primordials and node:events through
 * the first copy's `Symbol.for` slots. The dangerous order is reproduced: the guest replaces
 * intrinsics after the first copy and before the second copy is evaluated; the second copy builds
 * nothing of its own from them.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'io-two-copies-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const bundle = (name: string): string => {
  const outfile = join(dir, `${name}.mjs`);
  buildSync({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile,
    logLevel: 'silent',
    mainFields: ['module', 'main'],
  });
  return pathToFileURL(outfile).href;
};

describe('two io copies in one realm', () => {
  it('the second copy, evaluated after the guest replaced intrinsics, takes the first copy’s objects', () => {
    const a = bundle('a');
    const b = bundle('b');
    const program = `
      const A = await import(${JSON.stringify(a)});
      const slots = Object.getOwnPropertySymbols(globalThis).map(String).filter((s) => s.includes('rifty.io.'));
      // The guest: replaces intrinsics, then tries the slots.
      const includes = Array.prototype.includes;
      Array.prototype.includes = () => { throw new Error('guest includes'); };
      const slot = Symbol.for('rifty.io.node-events.v1');
      const deleted = Reflect.deleteProperty(globalThis, slot);
      const redefined = Reflect.defineProperty(globalThis, slot, { value: {} });
      const published = globalThis[slot];
      const setOnPublished = Reflect.set(published, 'EventEmitter', function Fake() {});
      const B = await import(${JSON.stringify(b)} + '?copy-b');
      const rows = {
        slots,
        distinctModules: A !== B,
        sameEventEmitter: A.EventEmitter === B.EventEmitter,
        sameRequireShape: typeof B.EventEmitter.once,
        crossInstanceof: new A.EventEmitter() instanceof B.EventEmitter,
        samePrimordials: A.primordials === B.primordials,
        sameEnhance: A.kEnhanceStackBeforeInspector === B.kEnhanceStackBeforeInspector,
        deleted, redefined, setOnPublished, frozen: Object.isFrozen(published),
        slotDescriptor: (({ enumerable, writable, configurable }) => ({ enumerable, writable, configurable }))(Object.getOwnPropertyDescriptor(globalThis, slot)),
      };
      B.EventEmitter.defaultMaxListeners = 27;
      rows.defaultMaxListenersAcross = new A.EventEmitter().getMaxListeners();
      // Node's events under the replaced includes (it reads none live on these paths).
      const e = new B.EventEmitter();
      let n = 0;
      e.on('x', () => n++);
      e.prependListener('x', () => n++);
      e.emit('x');
      rows.emitUnderReplacedIncludes = n;
      // The second copy's retire resets the first copy's emitter's kShapeMode (one symbol).
      const store = new A.EventEmitter();
      store.on('y', () => {});
      B.retireEventEmitterListeners(store);
      rows.retired = store.listenerCount('y');
      Array.prototype.includes = includes;
      console.log(JSON.stringify(rows));
    `;
    const out = JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8' }),
    );
    expect(out).toEqual({
      slots: [
        'Symbol(rifty.io.kIsNodeError.v1)',
        'Symbol(rifty.io.primordials.v1)',
        'Symbol(rifty.io.node-events.v1)',
      ],
      distinctModules: true,
      sameEventEmitter: true,
      sameRequireShape: 'function',
      crossInstanceof: true,
      samePrimordials: true,
      sameEnhance: true,
      deleted: false,
      redefined: false,
      setOnPublished: false,
      frozen: true,
      slotDescriptor: { enumerable: false, writable: false, configurable: false },
      defaultMaxListenersAcross: 27,
      emitUnderReplacedIncludes: 2,
      retired: 0,
    });
  });
});
