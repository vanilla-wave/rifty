import type { ParityCase } from '../../src/types.ts';

/**
 * A module whose top-level await rejects fails its waiting importers at once
 * (AsyncModuleExecutionRejected): the first rejection in evaluation order names the root's error,
 * however deep the module sits. Each rejects its importers before its own import()s
 * (spec AsyncModuleExecutionRejected): the outermost importer's import() first.
 */
const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      // t1: R → a, b; a → c, d. d starts before b; both throw after one await.
      't1/R.mjs': "import './a.mjs'; import './b.mjs';",
      't1/a.mjs': "import './c.mjs'; import './d.mjs';",
      't1/c.mjs': 'export const v = 1;',
      't1/d.mjs': "await null; throw new Error('d-fail');",
      't1/b.mjs': "await null; throw new Error('b-fail');",
      // t2: as t1, d two levels below a.
      't2/R.mjs': "import './a.mjs'; import './b.mjs';",
      't2/a.mjs': "import './c.mjs';",
      't2/c.mjs': "import './d.mjs';",
      't2/d.mjs': "await null; throw new Error('d-fail');",
      't2/b.mjs': "await null; throw new Error('b-fail');",
      // t3: a → b → c, import()ed c, b, a in one tick; c throws once all three wait.
      't3/a.mjs': "import './b.mjs';",
      't3/b.mjs': "import './c.mjs';",
      't3/c.mjs': "await new Promise((r) => setTimeout(r, 100)); throw new Error('c-fail');",
    },
  },
  code: `
    const out = [];
    for (const k of ['t1', 't2']) {
      const r = await import('./' + k + '/R.mjs').then(() => 'ok', (e) => e.message);
      const a = await import('./' + k + '/a.mjs').then(() => 'ok', (e) => e.message);
      out.push(k + ' R:' + r + ' a:' + a);
    }
    const order = [];
    const settle = (m) => (e) => order.push(m + ':' + (e ? e.message : 'ok'));
    await Promise.all(
      ['c', 'b', 'a'].map((m) => import('./t3/' + m + '.mjs').then(settle(m), settle(m))),
    );
    out.push('t3 ' + order.join(' '));
    console.log(out.join('\\n'));
  `,
  expected: [
    't1 R:d-fail a:d-fail',
    't2 R:d-fail a:d-fail',
    't3 a:c-fail b:c-fail c:c-fail',
    '',
  ].join('\n'),
};

export default c;
