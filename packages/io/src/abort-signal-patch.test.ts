/**
 * Product unit, retention, intrinsic-resilience, and mutant tests for the Cs `AbortSignal.prototype`
 * patch (`packages/io/src/abort-signal-patch.ts`).
 *
 * GC and mutant rows spawn `node --expose-gc` over the real product module (or a temp copy with one
 * strong-hold mutant injected) so every structure — including `entry.signal`, which Blink 148 masks
 * by holding `{signal}` itself — is guarded in the blocking Node gate.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const patchFile = join(here, 'abort-signal-patch.ts');
const ioIndexUrl = pathToFileURL(join(here, 'index.ts')).href;

async function runInChild(script: string, flags: string[] = []): Promise<string> {
  const { stdout } = await execFileAsync(
    process.execPath,
    ['--expose-gc', ...flags, '--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout.trim();
}

describe('host selection', () => {
  it('uses Node’s two native keys, leaves prototypes intact and releases dropped owners', async () => {
    const out = JSON.parse(
      await runInChild(
        `
      import { installAbortSignalPatch, EventEmitter } from ${JSON.stringify(ioIndexUrl)};
      import { createRequire } from 'node:module';
      const { kResistStopPropagation, kWeakHandler } = createRequire(import.meta.url)('internal/event_target');
      const stop = Event.prototype.stopImmediatePropagation;
      const keys = installAbortSignalPatch();
      const target = new AbortController().signal, kept = [], refs = [];
      function attach(keep, weak) {
        const owner = {}, fn = () => {};
        if (keep) kept.push(owner);
        refs.push(new WeakRef(fn));
        target.addEventListener('x', fn, weak ? { [keys.kWeakHandler]: owner } : {});
      }
      attach(true, true); attach(false, true); attach(false, false);
      async function alive() {
        for (let i = 0; i < 5; i++) { await new Promise(r => setImmediate(r)); globalThis.gc(); }
        return refs.map(ref => !!ref.deref());
      }
      const before = await alive();
      kept.length = 0;
      const after = await alive();
      const e = new Event('ready'), seen = [];
      const dispatch = () => {
        EventEmitter.once(target, 'ready').then(() => seen.push('ran'));
        target.dispatchEvent(e);
      };
      dispatch();
      target.addEventListener('ready', ev => ev.stopImmediatePropagation());
      dispatch();
      EventEmitter.once(target, 'ready').then(() => seen.push('late'));
      e.stopImmediatePropagation();
      await new Promise(r => setImmediate(r));
      console.log(JSON.stringify({
        keys: keys.kResistStopPropagation === kResistStopPropagation && keys.kWeakHandler === kWeakHandler,
        stable: installAbortSignalPatch() === keys,
        native: stop === Event.prototype.stopImmediatePropagation &&
          !Object.hasOwn(AbortSignal.prototype,'addEventListener') &&
          !Object.hasOwn(AbortSignal.prototype,'removeEventListener'),
        before, after, seen
      }));
    `,
        ['--expose-internals'],
      ),
    );
    expect(out).toEqual({
      keys: true,
      stable: true,
      native: true,
      before: [true, false, true],
      after: [false, false, true],
      seen: ['ran', 'ran'],
    });
  });

  it('rejects late binding before changing either prototype or the stream symbols', async () => {
    const out = await runInChild(`
      import { EventEmitter, installAbortSignalPatch, resistingOnceOptions } from ${JSON.stringify(ioIndexUrl)};
      const stop = Event.prototype.stopImmediatePropagation;
      EventEmitter.addAbortListener(new AbortController().signal, () => {});
      try { installAbortSignalPatch(); } catch (error) { console.log(error.message); }
      console.log(stop === Event.prototype.stopImmediatePropagation, Object.hasOwn(AbortSignal.prototype, 'addEventListener'), Object.getOwnPropertySymbols(resistingOnceOptions()).length);
    `);
    expect(out).toBe('node-events: internal/event_target bound after its first read\ntrue false 0');
  });
});

const browserUrl = pathToFileURL(patchFile).href;
describe('installAbortSignalPatch (Cs)', () => {
  it('is idempotent, scopes own listener methods to AbortSignal.prototype, and preserves native EventTarget', async () => {
    const out = JSON.parse(
      await runInChild(`
        import { installBrowserAbortSignalPatch as installAbortSignalPatch } from ${JSON.stringify(browserUrl)};
        const origETAdd = EventTarget.prototype.addEventListener;
        const origETRem = EventTarget.prototype.removeEventListener;
        const first = installAbortSignalPatch();
        const second = installAbortSignalPatch();
        const addDesc = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'addEventListener');
        const remDesc = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'removeEventListener');
        const stopDesc = Object.getOwnPropertyDescriptor(Event.prototype, 'stopImmediatePropagation');
        let constructAdd = 'ok';
        try { new AbortSignal.prototype.addEventListener(); } catch (e) { constructAdd = e.name; }
        console.log(JSON.stringify({
          sameSymbols: first === second && first.kResistStopPropagation === second.kResistStopPropagation && first.kWeakHandler === second.kWeakHandler,
          resistDesc: first.kResistStopPropagation.description,
          weakDesc: first.kWeakHandler.description,
          etUntouched: EventTarget.prototype.addEventListener === origETAdd && EventTarget.prototype.removeEventListener === origETRem,
          ownAdd: Object.hasOwn(AbortSignal.prototype, 'addEventListener'),
          ownRem: Object.hasOwn(AbortSignal.prototype, 'removeEventListener'),
          addMeta: [addDesc.value.name, addDesc.value.length, addDesc.writable, addDesc.enumerable, addDesc.configurable],
          remMeta: [remDesc.value.name, remDesc.value.length, remDesc.writable, remDesc.enumerable, remDesc.configurable],
          stopMeta: [stopDesc.value.name, stopDesc.value.length],
          constructAdd,
        }));
      `),
    );
    expect(out).toEqual({
      sameSymbols: true,
      resistDesc: 'kResistStopPropagation',
      weakDesc: 'kWeak',
      etUntouched: true,
      ownAdd: true,
      ownRem: true,
      addMeta: ['addEventListener', 2, true, true, true],
      remMeta: ['removeEventListener', 2, true, true, true],
      stopMeta: ['stopImmediatePropagation', 0],
      constructAdd: 'TypeError',
    });
  });

  it('passes all 6 non-retention defects (D01-D06), D17 invalid signal error, and survives guest intrinsic replacement', async () => {
    const out = JSON.parse(
      await runInChild(`
        import { installBrowserAbortSignalPatch as installAbortSignalPatch } from ${JSON.stringify(browserUrl)};
        const { kResistStopPropagation: R } = installAbortSignalPatch();
        const results = {};

        // D01: re-added resisting listener after {signal} removed it, then removed
        {
          const t = new AbortController().signal;
          let calls = 0;
          const f = () => calls++;
          const off = new AbortController();
          t.addEventListener('x', f, { [R]: true, signal: off.signal });
          off.abort();
          t.addEventListener('x', f, { [R]: true });
          t.removeEventListener('x', f);
          t.dispatchEvent(new Event('x'));
          results.d01 = calls;
        }
        // D02: nested dispatch stopping outer event A
        {
          const log = [];
          const a = new AbortController().signal;
          const b = new AbortController().signal;
          let evA;
          b.addEventListener('y', () => evA.stopImmediatePropagation());
          a.addEventListener('x', (e) => { evA = e; b.dispatchEvent(new Event('y')); log.push('L1-rest'); });
          a.addEventListener('x', () => log.push('R'), { [R]: true });
          a.dispatchEvent(new Event('x'));
          results.d02 = log;
        }
        // D03: plain R then capture R after stopper (registration order)
        {
          const log = [];
          const t = new AbortController().signal;
          t.addEventListener('x', (e) => e.stopImmediatePropagation());
          t.addEventListener('x', () => log.push('plainR'), { [R]: true });
          t.addEventListener('x', () => log.push('capR'), { [R]: true, capture: true });
          t.dispatchEvent(new Event('x'));
          results.d03 = log;
        }
        // D04: capture getter read once on remove
        {
          const t = new AbortController().signal;
          let calls = 0;
          const f = () => calls++;
          t.addEventListener('x', f, { [R]: true });
          let reads = 0;
          t.removeEventListener('x', f, { get capture() { return reads++ > 0; } });
          t.dispatchEvent(new Event('x'));
          results.d04 = [calls, reads];
        }
        // D05: function passed as options with [R], then removeEventListener(type, f)
        {
          const t = new AbortController().signal;
          let calls = 0;
          const f = () => calls++;
          const optFn = () => {};
          optFn[R] = true;
          t.addEventListener('x', f, optFn);
          t.removeEventListener('x', f);
          t.dispatchEvent(new Event('x'));
          results.d05 = calls;
        }
        // D06: primitive this throws TypeError
        {
          let prim = 'ok';
          try { AbortSignal.prototype.addEventListener.call(1, 'x', () => {}); } catch (e) { prim = e.name; }
          results.d06 = prim;
        }
        // D17: invalid {signal} throws WebIDL TypeError, never WeakRef error
        {
          results.d17 = [5, null, {}].map((s) => {
            try { new AbortController().signal.addEventListener('x', () => {}, { [R]: true, signal: s }); return 'ok'; }
            catch (e) { return e.name + ':' + (e.message.includes('WeakRef') ? 'WEAKREF_BUG' : 'host'); }
          });
        }
        // Primordials-only resilience: poison intrinsics after install, resisting abort still works
        {
          const saved = {
            mapGet: Map.prototype.get,
            mapSet: Map.prototype.set,
            mapDel: Map.prototype.delete,
            setAdd: Set.prototype.add,
            wmGet: WeakMap.prototype.get,
            wmSet: WeakMap.prototype.set,
            wsAdd: WeakSet.prototype.add,
            push: Array.prototype.push,
            idx: Array.prototype.indexOf,
            splice: Array.prototype.splice,
          };
          const bomb = () => { throw new Error('poisoned'); };
          Map.prototype.get = bomb;
          Map.prototype.set = bomb;
          Map.prototype.delete = bomb;
          Set.prototype.add = bomb;
          WeakMap.prototype.get = bomb;
          WeakMap.prototype.set = bomb;
          WeakSet.prototype.add = bomb;
          Array.prototype.push = bomb;
          Array.prototype.indexOf = bomb;
          Array.prototype.splice = bomb;
          const log = [];
          try {
            const ac = new AbortController();
            ac.signal.addEventListener('abort', (e) => {
              log[log.length] = 'stop';
              e.stopImmediatePropagation();
            });
            ac.signal.addEventListener(
              'abort',
              () => {
                log[log.length] = 'rescued';
              },
              { [R]: true, once: true },
            );
            ac.abort();
          } finally {
            Map.prototype.get = saved.mapGet;
            Map.prototype.set = saved.mapSet;
            Map.prototype.delete = saved.mapDel;
            Set.prototype.add = saved.setAdd;
            WeakMap.prototype.get = saved.wmGet;
            WeakMap.prototype.set = saved.wmSet;
            WeakSet.prototype.add = saved.wsAdd;
            Array.prototype.push = saved.push;
            Array.prototype.indexOf = saved.idx;
            Array.prototype.splice = saved.splice;
          }
          results.primordials = log;
        }
        console.log(JSON.stringify(results));
      `),
    );
    expect(out).toEqual({
      d01: 0,
      d02: ['R', 'L1-rest'],
      d03: ['plainR', 'capR'],
      d04: [0, 1],
      d05: 0,
      d06: 'TypeError',
      d17: ['TypeError:host', 'TypeError:host', 'TypeError:host'],
      primordials: ['stop', 'rescued'],
    });
  });

  it('keeps caller capture, removes the wrapper and ignores guest intrinsics in internal options and removal', async () => {
    const out = await runInChild(`
      import { installBrowserAbortSignalPatch as installAbortSignalPatch } from ${JSON.stringify(browserUrl)};
      import { getEventListeners } from 'node:events';
      const { kResistStopPropagation: R } = installAbortSignalPatch();
      const rows = [];
      for(const flag of [true, {capture:true}]) {
        const t = new AbortController().signal, f = () => {};
        t.addEventListener('x', f, {capture:true});
        t.removeEventListener('x', f, flag);
        rows.push(getEventListeners(t, 'x').length);
      }
      const t = new AbortController().signal, f = () => {};
      t.addEventListener('x', f, {capture:true,[R]:true});
      t.removeEventListener('x', f, {capture:true});
      rows.push(getEventListeners(t,'x').length);
      for (const stop of [false,true]) {
        const ac = new AbortController();
        if(stop) ac.signal.addEventListener('abort', e => e.stopImmediatePropagation());
        let calls = 0;
        Object.defineProperty(Object.prototype, 'signal', {configurable:true, value: AbortSignal.abort()});
        try {
          ac.signal.addEventListener('abort', () => calls++, {__proto__:null,[R]:true,once:true});
          ac.abort();
        } finally { delete Object.prototype.signal; }
        rows.push(calls);
      }
      for (const index of [0,1,2]) {
        const ac = new AbortController(), order = [], listeners = [0,1,2].map(i => () => order.push(i));
        for (const f of listeners) ac.signal.addEventListener('abort', f, { [R]:true });
        const desc = Object.getOwnPropertyDescriptor(Array,Symbol.species);
        try {
          Object.defineProperty(Array,Symbol.species,{configurable:true,get(){throw Error('species')}});
          ac.signal.removeEventListener('abort',listeners[index]);
        } catch (e) { order.push(e.message); }
        finally { Object.defineProperty(Array,Symbol.species,desc); }
        ac.abort();
        rows.push(order);
      }
      console.log(JSON.stringify(rows));
    `);
    expect(JSON.parse(out)).toEqual([1, 0, 0, 1, 1, [1, 2], [0, 2], [0, 1]]);
  });

  const retentionProbeBody = (moduleUrl: string) => `
    import { installBrowserAbortSignalPatch as installAbortSignalPatch } from ${JSON.stringify(moduleUrl)};
    const { kResistStopPropagation: R, kWeakHandler: W } = installAbortSignalPatch();
    const N = 100;
    const gc = async () => {
      for (let i = 0; i < 3; i++) {
        globalThis.gc();
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    const alive = (refs) => refs.filter((r) => r.deref() !== undefined).length;
    const keep = [];
    const out = {};

    // 1. states.ran: fired resisting once callbacks on kept AbortSignal, events kept
    {
      const t = new AbortController().signal;
      const saved = [];
      const fs = [];
      for (let i = 0; i < N; i++) {
        const f = (e) => saved.push(e);
        t.addEventListener('x', f, { [R]: true, once: true });
        fs.push(new WeakRef(f));
      }
      t.dispatchEvent(new Event('x'));
      await gc();
      out.statesRan = alive(fs);
      keep.push(t, saved);
    }
    // 2. entry.signal: signals dropped, {signal} of resisting listener on kept AbortSignal (not aborted)
    {
      const t = new AbortController().signal;
      const refs = [];
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        t.addEventListener('x', () => {}, { [R]: true, signal: ac.signal });
        refs.push(new WeakRef(ac.signal));
      }
      await gc();
      out.entrySignal = alive(refs);
      keep.push(t);
    }
    // 3. finalizer: 100 dropped AbortSignals with removed weak resisting listener whose callback stays alive
    {
      const keptCbs = [];
      const refs = [];
      const owner = {};
      for (let i = 0; i < N; i++) {
        const t = new AbortController().signal;
        const f = () => {};
        keptCbs.push(f);
        t.addEventListener('abort', f, { [R]: true, [W]: owner });
        t.removeEventListener('abort', f);
        refs.push(new WeakRef(t));
      }
      await gc();
      out.finalizerTargets = alive(refs);
      keep.push(keptCbs, owner);
    }
    // 4a. manyOwners (kept signal): 10k resisting {signal} once fired on kept AbortSignal
    {
      const t = new AbortController().signal;
      const acs = Array.from({ length: 200 }, () => new AbortController());
      for (let i = 0; i < 200; i++) {
        t.addEventListener('w', () => {}, { [R]: true, once: true, signal: acs[i].signal });
      }
      t.dispatchEvent(new Event('w'));
      await gc();
      const h0 = process.memoryUsage().heapUsed;
      const fs = [];
      for (let r = 0; r < 50; r++) {
        for (let i = 0; i < 200; i++) {
          const f = () => {};
          t.addEventListener('x', f, { [R]: true, once: true, signal: acs[i].signal });
          if (r === 0 && i < N) fs.push(new WeakRef(f));
        }
        t.dispatchEvent(new Event('x'));
      }
      await gc();
      out.manyOwnersKeptSignal = alive(fs);
      out.manyOwnersKeptSignalKiB = Math.round((process.memoryUsage().heapUsed - h0) / 1024);
      keep.push(t, acs);
    }
    // 4b. Path (a) (collected signal): 5k resisting {signal} in 5 batches of 1000 on kept AbortSignal
    {
      const t = new AbortController().signal;
      await gc();
      const h0 = process.memoryUsage().heapUsed;
      const fs = [];
      const sigs = [];
      for (let b = 0; b < 5; b++) {
        const liveFns = [];
        for (let i = 0; i < 1000; i++) {
          const inner = new AbortController();
          const f = () => {};
          if (b === 0 && i < N) {
            sigs.push(new WeakRef(inner.signal));
            fs.push(new WeakRef(f));
          }
          liveFns.push(f);
          t.addEventListener('x', f, { [R]: true, signal: inner.signal });
        }
        await gc();
        if (b === 0) out.pathASigsBefore = alive(sigs);
        for (let i = 0; i < liveFns.length; i++) t.removeEventListener('x', liveFns[i]);
      }
      await gc();
      out.pathACallbacks = alive(fs);
      out.pathAKiB = Math.round((process.memoryUsage().heapUsed - h0) / 1024);
      keep.push(t);
    }
    // A live owner alone keeps the callback callable after collection.
    {
      const owner = {};
      const ac = new AbortController();
      let calls = 0;
      ac.signal.addEventListener('abort', () => { calls++; }, { [R]: true, [W]: owner });
      await gc();
      ac.abort();
      out.heldOwnerCalls = calls;
      keep.push(owner, ac);
    }
    // 5. owners: 100 weak resisting listeners added on kept AbortSignal, one owner kept
    {
      const t = new AbortController().signal;
      const owner = {};
      const fs = [];
      for (let i = 0; i < N; i++) {
        const f = () => {};
        t.addEventListener('abort', f, { [R]: true, [W]: owner });
        fs.push(new WeakRef(f));
      }
      await gc();
      out.ownersOnePerOwner = alive(fs);
      keep.push(owner, t);
    }
    // 6. registry: 100 dropped AbortSignals with resisting listener
    {
      const refs = [];
      for (let i = 0; i < N; i++) {
        const t = new AbortController().signal;
        t.addEventListener('abort', () => {}, { [R]: true });
        refs.push(new WeakRef(t));
      }
      await gc();
      out.registryTargets = alive(refs);
    }
    // 7. Path (b): 20k unique event types added+removed with resist on kept AbortSignal (heap KiB)
    {
      const t = new AbortController().signal;
      const f = () => {};
      for (let i = 0; i < 200; i++) {
        t.addEventListener('w-' + i, f, { [R]: true });
        t.removeEventListener('w-' + i, f);
      }
      await gc();
      const h0 = process.memoryUsage().heapUsed;
      for (let i = 0; i < 20000; i++) {
        t.addEventListener('u-' + i, f, { [R]: true });
        t.removeEventListener('u-' + i, f);
      }
      await gc();
      out.pathBKiB = Math.round((process.memoryUsage().heapUsed - h0) / 1024);
      keep.push(t);
    }
    out._kept = keep.length;
    console.log(JSON.stringify(out));
  `;

  it('closes all retention rows (paths (a)/(b) + all 6 structures) under forced GC on live Node', async () => {
    const out = JSON.parse(await runInChild(retentionProbeBody(browserUrl))) as Record<
      string,
      number
    >;
    expect(out.statesRan).toBeLessThanOrEqual(1);
    expect(out.entrySignal).toBeLessThanOrEqual(1);
    expect(out.finalizerTargets).toBeLessThanOrEqual(1);
    expect(out.manyOwnersKeptSignal).toBeLessThanOrEqual(1);
    // Node 24.16.0 heap delta ~347 KiB clean. Keep the 600 KiB limit and the separate mutant check.
    expect(out.manyOwnersKeptSignalKiB).toBeLessThan(600);
    expect(out.pathASigsBefore).toBeLessThanOrEqual(1);
    expect(out.pathACallbacks).toBeLessThanOrEqual(1);
    // Measured ~86 KiB clean vs >1500 KiB under Path (a) mutant (>=2x headroom from real reading).
    expect(out.pathAKiB).toBeLessThan(600);
    expect(out.heldOwnerCalls).toBe(1);
    expect(out.ownersOnePerOwner).toBeLessThanOrEqual(1);
    expect(out.registryTargets).toBeLessThanOrEqual(1);
    // Measured ~<=100 KiB clean vs >1500 KiB under Path (b) mutant (>=2x headroom from real reading).
    expect(out.pathBKiB).toBeLessThan(600);
  }, 30_000);

  it('catches all structure mutants (including entry.signal, Path (a), Path (b) on Node) when each holds strongly', async () => {
    const src = readFileSync(patchFile, 'utf8');
    // Rewrite relative imports inside temp copy to absolute file URLs pointing to this package's src.
    const resolveRel = (s: string) =>
      s
        .replace(
          "'./events/bindings.ts'",
          JSON.stringify(pathToFileURL(join(here, 'events/bindings.ts')).href),
        )
        .replace(
          "'./node-event-target-symbols.ts'",
          JSON.stringify(pathToFileURL(join(here, 'node-event-target-symbols.ts')).href),
        )
        .replace(
          "'./primordials/node-primordials.ts'",
          JSON.stringify(pathToFileURL(join(here, 'primordials/node-primordials.ts')).href),
        );

    const MUTANTS: ReadonlyArray<{
      readonly name: string;
      readonly field: string;
      readonly threshold: number;
      readonly edits: readonly [string, string][];
    }> = [
      {
        name: 'states.ran (SafeSet instead of SafeWeakSet)',
        field: 'statesRan',
        threshold: 50,
        edits: [
          [
            'ran: new p.SafeWeakSet<Entry>()',
            'ran: new p.SafeSet<Entry>() as unknown as SafeWeakSetLike<Entry>',
          ],
        ],
      },
      {
        name: "entry's signal held strongly",
        field: 'entrySignal',
        threshold: 50,
        edits: [
          [
            'e.signal = new p.SafeWeakRef(signal as AbortSignal);',
            'e.signal = { deref: () => signal as AbortSignal };',
          ],
        ],
      },
      {
        name: 'finalizer holds entry strongly, never unregistered',
        field: 'finalizerTargets',
        threshold: 50,
        edits: [
          ['if (e.weak) finalizer.unregister(e);', ''],
          [
            '{ t: new p.SafeWeakRef(self), e: new p.SafeWeakRef(e) },',
            '{ t: new p.SafeWeakRef(self), e: { deref: () => e } },',
          ],
        ],
      },
      {
        name: 'manyOwners never pruned (kept signal)',
        field: 'manyOwnersKeptSignalKiB',
        threshold: 800,
        edits: [['held.delete(cb);', '']],
      },
      {
        name: 'Path (a) direct unlinkMany(target, cleanup) omitted',
        field: 'pathAKiB',
        threshold: 800,
        edits: [['unlinkMany(target, cleanup);', '']],
      },
      {
        name: 'Path (b) empty type buckets never deleted',
        field: 'pathBKiB',
        threshold: 800,
        edits: [['byType.delete(e.type);', '']],
      },
      {
        name: 'owners keep every listener',
        field: 'ownersOnePerOwner',
        threshold: 50,
        edits: [
          [
            '} else owners.set(owner as object, listener);',
            '} else { const all = (owners.get(owner as object) as unknown[] | undefined) ?? []; p.ArrayPrototypePush(all, listener); owners.set(owner as object, all); }',
          ],
        ],
      },
      {
        name: 'registry held by a realm-wide set',
        field: 'registryTargets',
        threshold: 50,
        edits: [
          [
            'if (bucket !== undefined) p.ArrayPrototypePush(bucket, e);',
            'if (bucket !== undefined) p.ArrayPrototypePush(bucket, e); ((h.g as { __alLeak?: unknown[] }).__alLeak ??= []).push(e);',
          ],
        ],
      },
    ];

    const dir = mkdtempSync(join(tmpdir(), 'abort-signal-mutants-'));
    try {
      for (const mutant of MUTANTS) {
        let mutated = resolveRel(src);
        for (const [from, to] of mutant.edits) {
          expect(mutated, `mutant "${mutant.name}" anchor missing: ${from}`).toContain(from);
          mutated = mutated.replace(from, to);
        }
        const file = join(dir, `${mutant.field}.ts`);
        writeFileSync(file, mutated);
        const out = JSON.parse(
          await runInChild(retentionProbeBody(pathToFileURL(file).href)),
        ) as Record<string, number>;
        expect(out[mutant.field], `mutant NOT caught: ${mutant.name}`).toBeGreaterThanOrEqual(
          mutant.threshold,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
