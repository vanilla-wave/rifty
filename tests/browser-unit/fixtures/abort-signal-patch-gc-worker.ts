/**
 * Dedicated worker entry for Chromium GC retention tests (`tests/browser-unit/abort-signal-patch.spec.ts`
 * and `tools/checks/abort-signal-patch-probe.mjs`): installs the real product Cs patch
 * (`packages/io/src/abort-signal-patch.ts`) and measures live object counts + heap deltas under
 * forced GC (`--js-flags=--expose-gc`).
 */
import { installAbortSignalPatch } from '../../../packages/io/src/abort-signal-patch.ts';

interface Request {
  readonly kind: 'run';
  readonly includeWaves?: boolean;
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const g = globalThis as unknown as { gc?: () => void };
const gc = async () => {
  for (let i = 0; i < 3; i++) {
    g.gc?.();
    await settle(30);
  }
};
const alive = (refs: WeakRef<object>[]) => refs.filter((r) => r.deref() !== undefined).length;

let nextId = 0;
const pending = new Map<number, (v: number) => void>();
const askHeap = (): Promise<number> =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    postMessage({ kind: 'heap', id });
  });

addEventListener('message', async (event: MessageEvent) => {
  const data = event.data as Request | { kind: 'heap-reply'; id: number; value: number };
  if (data.kind === 'heap-reply') {
    pending.get(data.id)?.(data.value);
    pending.delete(data.id);
    return;
  }
  try {
    const { kResistStopPropagation: R, kWeakHandler: W } = installAbortSignalPatch();
    const N = 100;
    const keep: unknown[] = [];
    const out: Record<string, unknown> = { hasGc: typeof g.gc === 'function' };

    // 0. Four Chromium engine facts Cs stands on (verified on both 148 and 108 worker realms)
    {
      const o1: string[] = [];
      const s1 = new AbortController().signal;
      s1.addEventListener('x', () => o1.push('plain'));
      s1.addEventListener('x', () => o1.push('capture'), { capture: true });
      s1.dispatchEvent(new Event('x'));
      const o2: string[] = [];
      const s2 = new AbortController().signal;
      s2.addEventListener('x', () => o2.push('capture'), { capture: true });
      s2.addEventListener('x', () => o2.push('plain'));
      s2.dispatchEvent(new Event('x'));
      const atTargetRegistrationOrder =
        o1.join(',') === 'plain,capture' && o2.join(',') === 'capture,plain';

      const sf = new AbortController().signal;
      let calls = 0;
      sf.addEventListener('x', (e) => {
        calls++;
        e.stopImmediatePropagation();
      });
      const ev = new Event('x');
      sf.dispatchEvent(ev);
      const afterFirst = ev.cancelBubble as boolean;
      ev.cancelBubble = false;
      const afterClear = ev.cancelBubble as boolean;
      sf.dispatchEvent(ev);
      const stopFlagPersistsOnNonDom = afterFirst === true && afterClear === true && calls === 1;

      const sp = new AbortController().signal;
      const seenSp: string[] = [];
      sp.addEventListener('x', (e) => {
        seenSp.push('L1');
        e.stopPropagation();
      });
      sp.addEventListener('x', () => seenSp.push('L2'));
      sp.dispatchEvent(new Event('x'));
      const stopPropagationDoesNotStopSameTarget = seenSp.join(',') === 'L1,L2';

      const seenErr: string[] = [];
      const onErr = (e: ErrorEvent) => {
        e.preventDefault();
        seenErr.push((e.error as Error | undefined)?.message ?? e.message);
      };
      addEventListener('error', onErr);
      const acErr = new AbortController();
      acErr.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
      acErr.signal.addEventListener(
        'abort',
        () => {
          throw new Error('rescued-boom');
        },
        { [R]: true, once: true } as AddEventListenerOptions,
      );
      acErr.abort();
      removeEventListener('error', onErr);
      const reportErrorRoutesRescuedThrow =
        typeof globalThis.reportError === 'function' && seenErr.join(',') === 'rescued-boom';

      out.engineFacts = {
        atTargetRegistrationOrder,
        stopFlagPersistsOnNonDom,
        stopPropagationDoesNotStopSameTarget,
        reportErrorRoutesRescuedThrow,
      };
    }

    // 1. states.ran: fired resisting once callbacks on kept AbortSignal, events kept
    {
      const t = new AbortController().signal;
      const saved: Event[] = [];
      const fs: WeakRef<object>[] = [];
      for (let i = 0; i < N; i++) {
        const f = (e: Event) => saved.push(e);
        t.addEventListener('x', f, { [R]: true, once: true } as AddEventListenerOptions);
        fs.push(new WeakRef(f));
      }
      t.dispatchEvent(new Event('x'));
      await gc();
      out.statesRan = alive(fs);
      keep.push(saved, t);
    }

    // 2. entry.signal: signals dropped, {signal} of resisting listener on kept AbortSignal
    {
      const t = new AbortController().signal;
      const refs: WeakRef<object>[] = [];
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        t.addEventListener('x', () => {}, {
          [R]: true,
          signal: ac.signal,
        } as AddEventListenerOptions);
        refs.push(new WeakRef(ac.signal));
      }
      await gc();
      out.entrySignal = alive(refs);
      keep.push(t);
    }

    // 3. finalizer: 100 dropped AbortSignals with removed weak resisting listener whose callback stays alive
    {
      const keptCbs: (() => void)[] = [];
      const refs: WeakRef<object>[] = [];
      const owner = {};
      for (let i = 0; i < N; i++) {
        const t = new AbortController().signal;
        const f = () => {};
        keptCbs.push(f);
        t.addEventListener('abort', f, { [R]: true, [W]: owner } as AddEventListenerOptions);
        t.removeEventListener('abort', f);
        refs.push(new WeakRef(t));
      }
      await gc();
      out.finalizerTargets = alive(refs);
      keep.push(keptCbs, owner);
    }

    // 4. weak owners dropped on kept AbortSignal
    {
      const t = new AbortController().signal;
      const owners: WeakRef<object>[] = [];
      const fs: WeakRef<object>[] = [];
      for (let i = 0; i < N; i++) {
        const owner = {};
        const f = () => {};
        t.addEventListener('abort', f, { [R]: true, [W]: owner } as AddEventListenerOptions);
        owners.push(new WeakRef(owner));
        fs.push(new WeakRef(f));
      }
      await gc();
      out.weakOwnersDropped = { owners: alive(owners), listeners: alive(fs) };
      keep.push(t);
    }

    // 5. owners: 1000 weak resisting listeners on kept AbortSignal, one owner kept
    {
      const t = new AbortController().signal;
      const owner = {};
      const fs: WeakRef<object>[] = [];
      for (let i = 0; i < 1000; i++) {
        const f = () => {};
        t.addEventListener('abort', f, { [R]: true, [W]: owner } as AddEventListenerOptions);
        fs.push(new WeakRef(f));
      }
      await gc();
      out.ownersOnePerOwner = alive(fs);
      keep.push(owner, t);
    }

    // 6. registry: 100 dropped AbortSignals with resisting listener
    {
      const refs: WeakRef<object>[] = [];
      for (let i = 0; i < N; i++) {
        const t = new AbortController().signal;
        t.addEventListener('abort', () => {}, { [R]: true } as AddEventListenerOptions);
        refs.push(new WeakRef(t));
      }
      await gc();
      out.registryTargets = alive(refs);
    }

    // 7. Path (a): {signal} collected before remove/fire on kept AbortSignal
    {
      const t = new AbortController().signal;
      const sigs: WeakRef<object>[] = [];
      const fs: WeakRef<object>[] = [];
      for (let i = 0; i < N; i++) {
        const inner = new AbortController();
        const f = () => {};
        sigs.push(new WeakRef(inner.signal));
        fs.push(new WeakRef(f));
        t.addEventListener('x', f, { [R]: true, signal: inner.signal } as AddEventListenerOptions);
      }
      await gc();
      const sigsBefore = alive(sigs);
      for (const ref of fs) {
        const f = ref.deref() as (() => void) | undefined;
        if (f) t.removeEventListener('x', f);
      }
      await gc();
      await gc();
      out.pathARemove = { sigsBefore, callbacksAfter: alive(fs) };
      keep.push(t);
    }

    // 8. Path (a) once: {signal} collected before abort fires on kept AbortSignal
    {
      const ac = new AbortController();
      const sigs: WeakRef<object>[] = [];
      const fs: WeakRef<object>[] = [];
      let fired = 0;
      for (let i = 0; i < N; i++) {
        const inner = new AbortController();
        const f = () => {
          fired++;
        };
        sigs.push(new WeakRef(inner.signal));
        fs.push(new WeakRef(f));
        ac.signal.addEventListener('abort', f, {
          [R]: true,
          once: true,
          signal: inner.signal,
        } as AddEventListenerOptions);
      }
      await gc();
      const sigsBefore = alive(sigs);
      ac.abort();
      await gc();
      await gc();
      out.pathAOnceAbort = { sigsBefore, fired, callbacksAfter: alive(fs) };
      keep.push(ac);
    }

    // 9. Path (b): 20,000 unique event types resisting add+remove on kept AbortSignal (heap KiB)
    {
      const t = new AbortController().signal;
      const f = () => {};
      for (let i = 0; i < 200; i++) {
        t.addEventListener(`w-${i}`, f, { [R]: true } as AddEventListenerOptions);
        t.removeEventListener(`w-${i}`, f);
      }
      await gc();
      const h0 = await askHeap();
      for (let i = 0; i < 20000; i++) {
        t.addEventListener(`u-${i}`, f, { [R]: true } as AddEventListenerOptions);
        t.removeEventListener(`u-${i}`, f);
      }
      await gc();
      const h1 = await askHeap();
      out.pathBUnique20kKiB = Math.round((h1 - h0) / 1024);
      keep.push(t);
    }

    // 10. Dropped AbortSignals with resisting {signal} on one kept signal
    {
      const ac = new AbortController();
      const refs: WeakRef<object>[] = [];
      for (let i = 0; i < 1000; i++) {
        const t = new AbortController().signal;
        t.addEventListener('x', () => {}, {
          [R]: true,
          signal: ac.signal,
        } as AddEventListenerOptions);
        refs.push(new WeakRef(t));
      }
      await gc();
      out.droppedTargetsWithSignal = alive(refs);
      keep.push(ac);
    }

    // 11. manyOwners (kept signals): 10k resisting {signal} once fired on kept AbortSignal (heap KiB)
    {
      const t = new AbortController().signal;
      const acs = Array.from({ length: 200 }, () => new AbortController());
      for (const ac of acs) {
        t.addEventListener('w', () => {}, {
          [R]: true,
          once: true,
          signal: ac.signal,
        } as AddEventListenerOptions);
      }
      t.dispatchEvent(new Event('w'));
      await gc();
      const h0 = await askHeap();
      for (let r = 0; r < 50; r++) {
        for (const ac of acs) {
          t.addEventListener('x', () => {}, {
            [R]: true,
            once: true,
            signal: ac.signal,
          } as AddEventListenerOptions);
        }
        t.dispatchEvent(new Event('x'));
      }
      await gc();
      const h1 = await askHeap();
      out.manyOwnersKeptSignalKiB = Math.round((h1 - h0) / 1024);
      keep.push(t, acs);
    }

    // 12. Path (a) 5k batches: {signal} collected before remove on kept AbortSignal (heap KiB)
    {
      const t = new AbortController().signal;
      await gc();
      const h0 = await askHeap();
      for (let b = 0; b < 5; b++) {
        const liveFns: (() => void)[] = [];
        for (let i = 0; i < 1000; i++) {
          const inner = new AbortController();
          const f = () => {};
          liveFns.push(f);
          t.addEventListener('x', f, {
            [R]: true,
            signal: inner.signal,
          } as AddEventListenerOptions);
        }
        await gc();
        for (const f of liveFns) t.removeEventListener('x', f);
      }
      await gc();
      const h1 = await askHeap();
      out.pathARemove5kKiB = Math.round((h1 - h0) / 1024);
      keep.push(t);
    }

    if (data.includeWaves) {
      // 13. rv4 control: raw WeakMap churn without delete vs with delete (20k / 40k / 60k / +40k burst)
      const measureRawWm = async (doDelete: boolean) => {
        const wm = new WeakMap<object, number>();
        for (let i = 0; i < 200; i++) {
          const k = {};
          wm.set(k, i);
          if (doDelete) wm.delete(k);
        }
        await gc();
        const h0 = await askHeap();
        const wave = async (n: number) => {
          for (let i = 0; i < n; i++) {
            const k = {};
            wm.set(k, i);
            if (doDelete) wm.delete(k);
          }
          await gc();
          return Math.round(((await askHeap()) - h0) / 1024);
        };
        const w20 = await wave(20000);
        const w40 = await wave(20000);
        const w60 = await wave(20000);
        const w40burst = await wave(40000);
        keep.push(wm);
        return { w20k: w20, w40k: w40, w60k: w60, burst40k: w40burst };
      };
      out.rawWeakMapNoDeleteKiB = await measureRawWm(false);
      out.rawWeakMapWithDeleteKiB = await measureRawWm(true);

      // 14. rv4 waves: 20k -> 40k -> 60k -> 40k-burst aborted resisting once on fresh AbortSignals
      const waveAborted = async () => {
        for (let i = 0; i < 200; i++) {
          const ac = new AbortController();
          ac.signal.addEventListener('abort', () => {}, {
            [R]: true,
            once: true,
          } as AddEventListenerOptions);
          ac.abort();
        }
        await gc();
        const h0 = await askHeap();
        const wave = async (n: number) => {
          for (let i = 0; i < n; i++) {
            const ac = new AbortController();
            ac.signal.addEventListener('abort', () => {}, {
              [R]: true,
              once: true,
            } as AddEventListenerOptions);
            ac.abort();
          }
          await gc();
          return Math.round(((await askHeap()) - h0) / 1024);
        };
        const w20 = await wave(20000);
        const w40 = await wave(20000);
        const w60 = await wave(20000);
        const burst40 = await wave(40000);
        return { w20k: w20, w40k: w40, w60k: w60, burst40k: burst40 };
      };
      out.rv4ResistingOnceWavesKiB = await waveAborted();
    }

    out._kept = keep.length;
    postMessage({ kind: 'done', result: out });
  } catch (error) {
    postMessage({
      kind: 'done',
      result: { error: `${(error as Error)?.name}: ${(error as Error)?.message}` },
    });
  }
});

postMessage({ kind: 'ready' });
