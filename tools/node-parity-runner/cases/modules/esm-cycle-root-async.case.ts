import type { ParityCase } from '../../src/types.ts';

/**
 * A module in a cycle is done when its cycle root is ([[CycleRoot]]): an importer from outside
 * the cycle, a later `import()` or `require()` of a member waits for, and fails with, the root.
 * Releases are signals, not timers: `sig.mjs` runs inside the second importer's evaluation.
 */
const peekA =
  'export const peekA = () => { try { return nsA.fromA; } catch (e) { return e.constructor.name; } };';

const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      // k1: a <-> b, b awaits t; a second root imports b while the cycle is pending.
      'k1/r1.mjs': "import './a.mjs';",
      'k1/a.mjs': "import './b.mjs'; __log.push('a'); export const fromA = 'A';",
      'k1/b.mjs': `import * as nsA from './a.mjs'; import './t.mjs'; __log.push('b'); ${peekA}`,
      'k1/t.mjs': "__log.push('t0'); __started(); await __released; __log.push('t1');",
      'k1/c.mjs':
        "import { peekA } from './b.mjs'; import './sig.mjs'; __log.push('c:' + peekA());",
      'k1/sig.mjs': '__release();',
      // k2: the same shape inside one graph.
      'k2/r.mjs': "import './a.mjs'; import './c.mjs';",
      'k2/a.mjs': "import './b.mjs'; __log.push('a'); export const fromA = 'A';",
      'k2/b.mjs': `import * as nsA from './a.mjs'; import './t.mjs'; __log.push('b'); ${peekA}`,
      'k2/t.mjs': 'await null; await null;',
      'k2/c.mjs': "import { peekA } from './b.mjs'; __log.push('c:' + peekA());",
      // k3: the cycle root throws after b; c imports b while pending.
      'k3/r1.mjs': "import './a.mjs';",
      'k3/a.mjs': "import './b.mjs'; __log.push('a'); throw new Error('a failed');",
      'k3/b.mjs': "import './a.mjs'; import './t.mjs'; __log.push('b'); export const v = 'B';",
      'k3/t.mjs': '__started(); await __released;',
      'k3/c.mjs': "import { v } from './b.mjs'; import './sig.mjs'; __log.push('c:' + v);",
      'k3/sig.mjs': '__release();',
      // k4: import() of b, already run, while its cycle root a awaits t.
      'k4/r1.mjs': "import './a.mjs';",
      'k4/a.mjs': "import './b.mjs'; import './t.mjs'; __log.push('a'); export const fromA = 'A';",
      'k4/b.mjs': `import * as nsA from './a.mjs'; __log.push('b'); ${peekA}`,
      'k4/t.mjs': `
        __log.push('t0');
        globalThis.__late = import('./b.mjs').then((m) => __log.push('b-import:' + m.peekA()));
        await null; await null; await null;
        __log.push('t1');
      `,
      // k5: no top-level await; the root throws, b ran. Later import() and require() of b.
      'k5/a.mjs': "import './b.mjs'; throw new Error('a-fail');",
      'k5/b.mjs': "import './a.mjs'; export const b = 1;",
      // k6: k5 evaluated by require(esm).
      'k6/a.mjs': "import './b.mjs'; throw new Error('a-fail');",
      'k6/b.mjs': "import './a.mjs'; export const b = 1;",
      // k7: import() of a member before its cycle is evaluated: it settles with the root.
      'k7/a.mjs': "import './b.mjs'; await null; throw new Error('A failed');",
      'k7/b.mjs': "import './a.mjs'; export const b = 'B';",
      // k8: as k7, no throw: the member's import() never sees the root in TDZ.
      'k8/a.mjs':
        "import './b.mjs'; for (let i = 0; i < 8; i++) await null; export const fromA = 'A';",
      'k8/b.mjs': `import * as nsA from './a.mjs'; ${peekA}`,
      // k9: after the root failed, require() and import() of fresh importers of a member.
      'k9/a.mjs': "import './b.mjs'; throw new Error('a-fail');",
      'k9/b.mjs': "import './a.mjs'; export const b = 1;",
      'k9/c.mjs': "import './b.mjs'; __log.push('c');",
      'k9/d.mjs': "import './b.mjs'; __log.push('d');",
      // k10: require() of a member, and of a fresh importer of it, while the cycle is open.
      'k10/r.mjs': "import './a.mjs';",
      'k10/a.mjs': `import './b.mjs'; import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        const tryReq = (s) => { try { return 'ok:' + Object.keys(require(s)).join('+'); } catch (e) { return e.code; } };
        __log.push('a:' + tryReq('./b.mjs') + ',' + tryReq('./x.mjs'));`,
      'k10/b.mjs': "import './a.mjs'; export const vb = 1;",
      'k10/x.mjs': "import { vb } from './b.mjs'; export const vx = vb;",
      // k11: as k10's member require, the cycle has top-level await.
      'k11/a.mjs': `import './b.mjs'; import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        try { require('./b.mjs'); __log.push('a:ok'); } catch (e) { __log.push('a:' + e.code); }
        await null;`,
      'k11/b.mjs': "import './a.mjs'; export const b = 1;",
      // k12: require() of a synchronous graph whose cycle a sibling reaches while it is open.
      'k12/a.mjs':
        "import './b.mjs'; import { vd } from './d.mjs'; __log.push('a:' + vd); export const va = 'A';",
      'k12/b.mjs': "import './a.mjs'; __log.push('b'); export const vb = 'B';",
      'k12/d.mjs': "import { vb } from './b.mjs'; __log.push('d'); export const vd = 'D' + vb;",
      'k12/p.mjs': "import './q.mjs'; import './s.mjs'; __log.push('p');",
      'k12/q.mjs': "import './r.mjs'; __log.push('q');",
      'k12/r.mjs': "import './p.mjs'; __log.push('r'); export const vr = 1;",
      'k12/s.mjs': "import { vr } from './r.mjs'; __log.push('s' + vr);",
    },
  },
  code: `
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    const out = [];
    const signals = () => {
      let started, release;
      globalThis.__started = () => started();
      const startedP = new Promise((r) => { started = r; });
      globalThis.__released = new Promise((r) => { release = r; });
      globalThis.__release = () => release();
      return startedP;
    };
    const settle = (p, name) => p.then(() => name + ' ok', (e) => (globalThis.__errs.push(e), name + ' rej:' + e.message));
    for (const k of ['k1', 'k3']) {
      globalThis.__log = [];
      globalThis.__errs = [];
      const started = signals();
      const p1 = settle(import('./' + k + '/r1.mjs'), 'r1');
      await started;
      const p2 = settle(import('./' + k + '/c.mjs'), 'c');
      const res = await Promise.all([p1, p2]);
      const same = globalThis.__errs.every((e) => e === globalThis.__errs[0]);
      out.push(k + ' ' + res.join(' ; ') + ' | ' + __log.join(',') + ' | same=' + same);
    }
    globalThis.__log = [];
    await import('./k2/r.mjs');
    out.push('k2 ' + __log.join(','));
    globalThis.__log = [];
    await import('./k4/r1.mjs');
    __log.push('r1-done');
    await globalThis.__late;
    out.push('k4 ' + __log.join(','));
    const errs = [];
    for (const step of [() => import('./k5/a.mjs'), () => import('./k5/b.mjs'), async () => require('./k5/b.mjs')]) {
      try { await step(); errs.push(null); } catch (e) { errs.push(e); }
    }
    out.push('k5 ' + errs.map((e) => (e ? e.message : 'ok')).join(',') + ' same=' + errs.every((e) => e === errs[0]));
    errs.length = 0;
    for (const step of [async () => require('./k6/a.mjs'), () => import('./k6/b.mjs'), async () => require('./k6/b.mjs')]) {
      try { await step(); errs.push(null); } catch (e) { errs.push(e); }
    }
    out.push('k6 ' + errs.map((e) => (e ? e.message : 'ok')).join(',') + ' same=' + errs.every((e) => e === errs[0]));
    const k7 = await Promise.allSettled([import('./k7/a.mjs'), import('./k7/b.mjs')]);
    out.push('k7 ' + k7.map((r) => (r.status === 'fulfilled' ? 'ok' : r.reason.message)).join(','));
    const [, k8b] = await Promise.all([import('./k8/a.mjs'), import('./k8/b.mjs').then((m) => m.peekA())]);
    out.push('k8 ' + k8b);
    errs.length = 0;
    globalThis.__log = [];
    for (const step of [() => import('./k9/a.mjs'), async () => require('./k9/c.mjs'), () => import('./k9/d.mjs')]) {
      try { await step(); errs.push(null); } catch (e) { errs.push(e); }
    }
    out.push('k9 ' + errs.map((e) => (e ? e.message : 'ok')).join(',') + ' same=' + errs.every((e) => e === errs[0]) + ' ran=' + __log.join('+'));
    globalThis.__log = [];
    await import('./k10/r.mjs');
    out.push('k10 ' + __log.join(','));
    globalThis.__log = [];
    await import('./k11/a.mjs');
    out.push('k11 ' + __log.join(','));
    for (const entry of ['a', 'p']) {
      globalThis.__log = [];
      let got;
      try { got = 'ok:' + Object.keys(require('./k12/' + entry + '.mjs')).join('+'); } catch (e) { got = e.code; }
      out.push('k12 ' + entry + ' ' + got + ' ' + __log.join(','));
    }
    console.log(out.join('\\n'));
  `,
  expected: [
    'k1 r1 ok ; c ok | t0,t1,b,a,c:A | same=true',
    'k3 r1 rej:a failed ; c rej:a failed | b,a | same=true',
    'k2 b,a,c:A',
    'k4 b,t0,t1,a,b-import:A,r1-done',
    'k5 a-fail,a-fail,a-fail same=true',
    'k6 a-fail,a-fail,a-fail same=true',
    'k7 A failed,A failed',
    'k8 A',
    'k9 a-fail,a-fail,a-fail same=true ran=',
    'k10 a:ERR_REQUIRE_CYCLE_MODULE,ERR_REQUIRE_CYCLE_MODULE',
    'k11 a:ERR_REQUIRE_ASYNC_MODULE',
    'k12 a ok:va b,d,a:DB',
    'k12 p ok: r,q,s1,p',
    '',
  ].join('\n'),
};

export default c;
