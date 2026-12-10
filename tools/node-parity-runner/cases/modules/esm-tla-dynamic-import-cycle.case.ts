import type { ParityCase } from '../../src/types.ts';

/**
 * A module cycle closed through `import()` while an ancestor sits in top-level
 * await. `b` imports `a`, which finished evaluating; the awaiting ancestor is no
 * dependency of `b`, so `b` evaluates at once (Node: `g1 B+A`), and neighbours of
 * that graph. A watchdog prints `pending` for a graph that never settles. The graph
 * Node itself never settles (b imports the awaiting module) is a unit row: its
 * pending `import()` holds rifty's loop (`backlog/runtime-js/esm-unsettled-top-level-await`).
 */
const a = `
  export const fromA = 'A';
  export async function loadB() { return (await import('./b.mjs')).fromB; }
`;
const b = "import { fromA } from './a.mjs'; export const fromB = 'B+' + fromA;";

const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      // Static entry edge, the awaiting module is the entry.
      'g1/entry.mjs': "import { loadB } from './a.mjs'; export const got = await loadB();",
      'g1/a.mjs': a,
      'g1/b.mjs': b,
      // Closed through two dynamic imports.
      'g2/entry.mjs': `
        const { loadB } = await import('./a.mjs');
        export const got = await loadB();
      `,
      'g2/a.mjs': a,
      'g2/b.mjs': "const { fromA } = await import('./a.mjs'); export const fromB = 'B+' + fromA;",
      // Closed through a re-export the entry shares.
      'g3/entry.mjs': "import { loadB } from './re.mjs'; export const got = await loadB();",
      'g3/re.mjs': "export { fromA, loadB } from './a.mjs';",
      'g3/a.mjs': a,
      'g3/b.mjs': "import { fromA } from './re.mjs'; export const fromB = 'B+' + fromA;",
      // The awaiting module sits between the entry and the cycle.
      'g4/entry.mjs': "import { got } from './mid.mjs'; export const seen = 'entry:' + got;",
      'g4/mid.mjs': "import { loadB } from './a.mjs'; export const got = await loadB();",
      'g4/a.mjs': a,
      'g4/b.mjs': b,
      // Rejection: the same error reaches each importer.
      'g5/entry.mjs': `
        import { loadB } from './a.mjs';
        const first = await loadB().then(() => 'ok', (e) => e);
        const second = await loadB().then(() => 'ok', (e) => e);
        export const got = first.message + ' same:' + (first === second);
      `,
      'g5/a.mjs': a,
      'g5/b.mjs': "import { fromA } from './a.mjs'; throw new Error('b failed after ' + fromA);",
      // `a` evaluated by require(esm); `b` reaches it by require(esm) too.
      'g6/entry.mjs': `
        import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        const { loadB } = require('./a.mjs');
        export const got = await loadB();
      `,
      'g6/a.mjs': a,
      'g6/b.mjs': `
        import { createRequire } from 'node:module';
        const { fromA } = createRequire(import.meta.url)('./a.mjs');
        export const fromB = 'B+' + fromA;
      `,
      // `b` imports a module still in its own top-level await: waits for it only.
      'g7/entry.mjs': "import './x.mjs'; export const got = await globalThis.__g7;",
      'g7/x.mjs': `
        globalThis.__g7 = import('./b.mjs').then((m) => m.fromB);
        await null;
        export const fromX = 'X';
      `,
      'g7/b.mjs': "import { fromX } from './x.mjs'; export const fromB = 'B+' + fromX;",
      // Two awaiting siblings load the same module; evaluation order.
      'g8/entry.mjs': `
        import { r1 } from './m1.mjs';
        import { r2 } from './m2.mjs';
        export const got = [r1, r2, globalThis.__g8.join(',')].join(' ');
      `,
      'g8/m1.mjs': `
        import { loadB } from './a.mjs';
        globalThis.__g8 = ['m1'];
        export const r1 = await loadB();
        globalThis.__g8.push('m1-done');
      `,
      'g8/m2.mjs': `
        import { loadB } from './a.mjs';
        globalThis.__g8.push('m2');
        export const r2 = await loadB();
        globalThis.__g8.push('m2-done');
      `,
      'g8/a.mjs': a,
      'g8/b.mjs':
        "import { fromA } from './a.mjs'; globalThis.__g8.push('b'); export const fromB = 'B+' + fromA;",
      // An async rejection; a later importer of the failed module gets the same error.
      'g9/entry.mjs': `
        import { loadB } from './a.mjs';
        const first = await loadB().catch((e) => e);
        const second = await import('./c.mjs').catch((e) => e);
        export const got = [first.message, first === second, globalThis.__g9 ?? 'c-not-run'].join(' ');
      `,
      'g9/a.mjs': a,
      'g9/b.mjs':
        "import { fromA } from './a.mjs'; await null; throw new Error('b failed ' + fromA);",
      'g9/c.mjs': "import './b.mjs'; globalThis.__g9 = 'c-ran';",
      // The same module imported twice at once, and by itself while it evaluates.
      'g10/entry.mjs': `
        import { loadB, log } from './a.mjs';
        log.push('entry');
        const [x, y] = await Promise.all([loadB(), loadB()]);
        export const got = [x, y, log.join(',')].join(' ');
      `,
      'g10/a.mjs':
        "export const log = ['a']; export const fromA = 'A'; export async function loadB() { return (await import('./b.mjs')).fromB; }",
      'g10/b.mjs': `
        import { fromA, log } from './a.mjs';
        log.push('b-start');
        const self = import('./b.mjs');
        await null;
        log.push('b-end');
        export const fromB = 'B+' + fromA;
      `,
      // Two roots imported at once share a module in top-level await: they resume in import order.
      'g11/entry.mjs': `
        globalThis.__g11 = [];
        await Promise.all([import('./ra.mjs'), import('./rb.mjs')]);
        export const got = globalThis.__g11.join(',');
      `,
      'g11/ra.mjs': "import './s.mjs'; globalThis.__g11.push('ra');",
      'g11/rb.mjs': "import './s.mjs'; globalThis.__g11.push('rb');",
      'g11/s.mjs': `
        globalThis.__g11.push('s0');
        await new Promise((resolve) => setTimeout(resolve, 5));
        globalThis.__g11.push('s1');
      `,
    },
  },
  code: `
    const order = [];
    for (const name of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10', 'g11']) {
      let timer;
      const watchdog = new Promise((resolve) => { timer = setTimeout(() => resolve('pending'), 300); });
      const settled = import('./' + name + '/entry.mjs').then(
        (ns) => ns.got ?? ns.seen,
        (error) => 'rejected:' + error.message,
      );
      order.push(name + ' ' + (await Promise.race([settled, watchdog])));
      clearTimeout(timer);
    }
    console.log(order.join('\\n'));
  `,
  expected: [
    'g1 B+A',
    'g2 B+A',
    'g3 B+A',
    'g4 entry:B+A',
    'g5 b failed after A same:true',
    'g6 B+A',
    'g7 B+X',
    'g8 B+A B+A m1,m2,b,m1-done,m2-done',
    'g9 b failed A true c-not-run',
    'g10 B+A B+A a,entry,b-start,b-end',
    'g11 s0,s1,ra,rb',
    '',
  ].join('\n'),
};

export default c;
