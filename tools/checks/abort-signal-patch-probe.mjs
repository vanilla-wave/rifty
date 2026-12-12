#!/usr/bin/env node
/**
 * Reproducible CLI probe for the Cs `AbortSignal.prototype` patch (`packages/io/src/abort-signal-patch.ts`).
 * Reproduces the retention rows (Paths (a) & (b), rv4 multi-wave heap + raw WeakMap controls,
 * and all 6 structure mutants on AbortSignal targets) on:
 *   - live Node v24.16.0:  node --expose-gc --expose-internals tools/checks/abort-signal-patch-probe.mjs --node
 *   - Chromium 148:        node tools/checks/abort-signal-patch-probe.mjs --port 5581
 *   - Chromium 108 floor:  node tools/checks/abort-signal-patch-probe.mjs --port 5581 --exe /tmp/c108/browsers/chromium-1033/chrome-linux/chrome
 * Add `--mutants` to run the structure mutant table in Chromium (148 or 108) against the real product file.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const { values: o } = parseArgs({
  options: {
    node: { type: 'boolean', default: false },
    exe: { type: 'string' },
    port: { type: 'string', default: '5581' },
    mutants: { type: 'boolean', default: false },
    waves: { type: 'boolean', default: false },
  },
});

if (o.node) {
  const require = createRequire(import.meta.url);
  const events = require('node:events');
  const { kResistStopPropagation: R } = require('internal/event_target');
  const gc = async () => {
    for (let i = 0; i < 3; i++) {
      globalThis.gc();
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  const alive = (refs) => refs.filter((r) => r.deref() !== undefined).length;
  const kb = (b) => Math.round(b / 1024);
  const keep = [];
  const N = 100;
  const out = { runtime: `Node ${process.version}` };
  {
    const t = new AbortController().signal;
    const sigs = [];
    const fs = [];
    for (let i = 0; i < N; i++) {
      const inner = new AbortController();
      const f = () => {};
      sigs.push(new WeakRef(inner.signal));
      fs.push(new WeakRef(f));
      t.addEventListener('x', f, { [R]: true, signal: inner.signal });
    }
    await gc();
    const sigsBefore = alive(sigs);
    for (const ref of fs) {
      const f = ref.deref();
      if (f) t.removeEventListener('x', f);
    }
    await gc();
    out.pathARemove = { sigsBefore, callbacksAfter: alive(fs) };
    keep.push(t);
  }
  {
    const t = new AbortController().signal;
    const f = () => {};
    for (let i = 0; i < 200; i++) {
      t.addEventListener(`w-${i}`, f, { [R]: true });
      t.removeEventListener(`w-${i}`, f);
    }
    await gc();
    const h0 = process.memoryUsage().heapUsed;
    for (let i = 0; i < 20000; i++) {
      t.addEventListener(`u-${i}`, f, { [R]: true });
      t.removeEventListener(`u-${i}`, f);
    }
    await gc();
    out.pathBUnique20kKiB = kb(process.memoryUsage().heapUsed - h0);
    keep.push(t);
  }
  {
    const t = new EventTarget();
    for (let i = 0; i < 200; i++) {
      const ac = new AbortController();
      const p = events.once(t, `w-${i}`, { signal: ac.signal }).catch(() => {});
      ac.abort();
      await p;
    }
    await gc();
    const h0 = process.memoryUsage().heapUsed;
    const wave = async (s, n) => {
      for (let i = s; i < s + n; i++) {
        const ac = new AbortController();
        const p = events.once(t, `reply-${i}`, { signal: ac.signal }).catch(() => {});
        ac.abort();
        await p;
      }
      await gc();
      return process.memoryUsage().heapUsed;
    };
    const h20 = await wave(0, 20000);
    const h40 = await wave(20000, 20000);
    const h60 = await wave(40000, 20000);
    out.rv4WavesKiB = { w20k: kb(h20 - h0), w40k: kb(h40 - h0), w60k: kb(h60 - h0) };
    keep.push(t);
  }
  out.kept = keep.length;
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}

const { chromium } = createRequire(join(repo, 'package.json'))('@playwright/test');
const port = Number(o.port);
const origin = `http://localhost:${port}`;
const busy = await fetch(`${origin}/`).then(
  () => true,
  () => false,
);
if (busy) throw new Error(`port ${port} is in use; pick another --port`);

const server = spawn('sh', ['-c', `npx vite --force --port ${port} --strictPort`], {
  cwd: join(repo, 'apps/playground'),
  env: { ...process.env, RIFTY_PLAYGROUND_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
});
let log = '';
server.stdout.on('data', (d) => {
  log += d;
});
server.stderr.on('data', (d) => {
  log += d;
});
const stop = () => {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {}
};
process.on('exit', stop);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(sig, () => {
    stop();
    process.exit(1);
  });
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${origin}/unit-harness.html`)).ok) break;
  } catch {}
  if (i > 240) throw new Error(`vite dev server did not start:\n${log}`);
  await new Promise((r) => setTimeout(r, 500));
}

const workerUrl = `/@fs${repo}/tests/browser-unit/fixtures/abort-signal-patch-gc-worker.ts`;
const browser = await chromium.launch({
  executablePath: o.exe,
  args: ['--js-flags=--expose-gc'],
});
const version = browser.version();

async function runWorker(includeWaves, mutant) {
  const context = await browser.newContext();
  let served = false;
  if (mutant !== undefined) {
    // Scope each source variation to this context. Never rewrite the user's checkout.
    const { transform } = await import('esbuild');
    const { code } = await transform(mutant, { loader: 'ts', format: 'esm', target: 'es2022' });
    await context.route(
      (url) => url.pathname.endsWith('/io/src/abort-signal-patch.ts'),
      (route) => {
        served = true;
        return route.fulfill({ contentType: 'text/javascript', body: code });
      },
    );
  }
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  let workerSession;
  let nextId = 1000;
  const pending = new Map();
  cdp.on('Target.attachedToTarget', (e) => {
    if (e.targetInfo.type === 'worker') workerSession = e.sessionId;
  });
  cdp.on('Target.receivedMessageFromTarget', (e) => {
    const m = JSON.parse(e.message);
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  });
  await cdp.send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: false,
  });
  await page.exposeFunction('__asHeap', async () => {
    const res = await new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      cdp.send('Target.sendMessageToTarget', {
        sessionId: workerSession,
        message: JSON.stringify({ id, method: 'Runtime.getHeapUsage', params: {} }),
      });
    });
    return res.usedSize;
  });
  await page.goto(`${origin}/unit-harness.html`);
  const result = await page.evaluate(
    async ({ url, includeWaves }) => {
      const w = new Worker(`${url}?t=${Date.now()}`, { type: 'module' });
      return await new Promise((resolve) => {
        w.addEventListener('error', (e) => resolve({ error: e.message }));
        w.addEventListener('message', async (e) => {
          const d = e.data;
          if (d.kind === 'ready') w.postMessage({ kind: 'run', includeWaves });
          else if (d.kind === 'heap') {
            const value = await window.__asHeap();
            w.postMessage({ kind: 'heap-reply', id: d.id, value });
          } else if (d.kind === 'done') resolve(d.result);
        });
      });
    },
    { url: workerUrl, includeWaves },
  );
  await context.close();
  if (mutant !== undefined && !served) throw new Error('mutant module was not requested');
  if (result.error || !result.hasGc) throw new Error(result.error ?? 'missing exposed GC');
  return result;
}

const patchPath = join(repo, 'packages/io/src/abort-signal-patch.ts');
const originalSrc = readFileSync(patchPath, 'utf8');

try {
  const base = await runWorker(o.waves);
  console.log(JSON.stringify({ chromium: version, retention: base }, null, 2));
  if (o.mutants) {
    const MUTANTS = [
      {
        name: 'states.ran (SafeSet instead of SafeWeakSet)',
        check: (m) => m.statesRan > base.statesRan,
        detail: (m) => `statesRan ${base.statesRan} -> ${m.statesRan}`,
        edits: [
          [
            'ran: new p.SafeWeakSet<Entry>()',
            'ran: new p.SafeSet<Entry>() as unknown as SafeWeakSetLike<Entry>',
          ],
        ],
      },
      {
        name: "entry's signal held strongly",
        check: (m) => m.entrySignal > base.entrySignal,
        detail: (m) => `entrySignal ${base.entrySignal} -> ${m.entrySignal}`,
        edits: [
          [
            'e.signal = new p.SafeWeakRef(signal as AbortSignal);',
            'e.signal = { deref: () => signal as AbortSignal };',
          ],
        ],
      },
      {
        name: 'finalizer holds entry strongly, never unregistered',
        check: (m) => m.finalizerTargets > base.finalizerTargets,
        detail: (m) => `finalizerTargets ${base.finalizerTargets} -> ${m.finalizerTargets}`,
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
        check: (m) => m.manyOwnersKeptSignalKiB > base.manyOwnersKeptSignalKiB + 400,
        detail: (m) =>
          `manyOwnersKeptSignalKiB ${base.manyOwnersKeptSignalKiB} -> ${m.manyOwnersKeptSignalKiB}`,
        edits: [['held.delete(cb);', '']],
      },
      {
        name: 'Path (a) direct unlinkMany(target, cleanup) omitted',
        check: (m) => m.pathARemove5kKiB > base.pathARemove5kKiB + 400,
        detail: (m) => `pathARemove5kKiB ${base.pathARemove5kKiB} -> ${m.pathARemove5kKiB}`,
        edits: [['unlinkMany(target, cleanup);', '']],
      },
      {
        name: 'Path (b) empty type buckets never deleted',
        check: (m) => m.pathBUnique20kKiB > base.pathBUnique20kKiB + 400,
        detail: (m) => `pathBUnique20kKiB ${base.pathBUnique20kKiB} -> ${m.pathBUnique20kKiB}`,
        edits: [['byType.delete(e.type);', '']],
      },
      {
        name: 'owners keep every listener',
        check: (m) => m.ownersOnePerOwner > base.ownersOnePerOwner,
        detail: (m) => `ownersOnePerOwner ${base.ownersOnePerOwner} -> ${m.ownersOnePerOwner}`,
        edits: [
          [
            '} else owners.set(owner as object, listener);',
            '} else { const all = (owners.get(owner as object) as unknown[] | undefined) ?? []; p.ArrayPrototypePush(all, listener); owners.set(owner as object, all); }',
          ],
        ],
      },
      {
        name: 'registry held by a realm-wide set',
        check: (m) => m.registryTargets > base.registryTargets,
        detail: (m) => `registryTargets ${base.registryTargets} -> ${m.registryTargets}`,
        edits: [
          [
            'if (bucket !== undefined) p.ArrayPrototypePush(bucket, e);',
            'if (bucket !== undefined) p.ArrayPrototypePush(bucket, e); ((h.g as { __alLeak?: unknown[] }).__alLeak ??= []).push(e);',
          ],
        ],
      },
    ];
    console.log(`\n=== Product Cs mutants, Chromium ${version} ===`);
    for (const mut of MUTANTS) {
      let src = originalSrc;
      for (const [from, to] of mut.edits) {
        if (!src.includes(from)) throw new Error(`mutant "${mut.name}" anchor not found: ${from}`);
        src = src.replace(from, to);
      }
      const res = await runWorker(false, src);
      console.log(
        `${mut.check(res) ? 'CAUGHT    ' : 'NOT CAUGHT'} ${mut.name} (${mut.detail(res)})`,
      );
    }
  }
} finally {
  await browser.close();
  stop();
}
process.exit(0);
