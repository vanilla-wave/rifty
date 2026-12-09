import type { ParityCase } from '../../src/types.ts';

/**
 * Preparation (load/link) failures: a graph names the first failing module in DFS order, and a
 * second graph waiting on a shared module whose preparation failed rejects instead of hanging.
 */
// e1-n: a and b share s; s's dependency x does not parse. b starts n microtasks after a.
const shared: Record<string, string> = {};
for (let n = 0; n < 4; n++) {
  shared[`e1-${n}/a.mjs`] = "import './s.mjs';";
  shared[`e1-${n}/b.mjs`] = "import './s.mjs';";
  shared[`e1-${n}/s.mjs`] = "import './x.mjs';";
  shared[`e1-${n}/x.mjs`] = 'export const = ;';
}

const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      ...shared,
      // e2: R → a; a → a1, a2; the deeper a11 fails first in DFS order.
      'e2/R.mjs': "import './a.mjs';",
      'e2/a.mjs': "import './a1.mjs'; import './a2.mjs';",
      'e2/a1.mjs': "import './a11.mjs';",
      'e2/a11.mjs': "import './missing-x.mjs';",
      'e2/a2.mjs': "import './missing-y.mjs';",
      // e3: as e2, a11 does not parse.
      'e3/R.mjs': "import './a.mjs';",
      'e3/a.mjs': "import './a1.mjs'; import './a2.mjs';",
      'e3/a1.mjs': "import './a11.mjs';",
      'e3/a11.mjs': 'export const = 1;',
      'e3/a2.mjs': "import './missing-y.mjs';",
      // e4: the same order between the root's own dependencies.
      'e4/R.mjs': "import './a.mjs'; import './b.mjs';",
      'e4/a.mjs': "import './a2.mjs';",
      'e4/a2.mjs': "import './missing-x.mjs';",
      'e4/b.mjs': "import './missing-y.mjs';",
      // e6-n: as e5 one level down: R → m; m → a (prepared by another graph), b.
      ...Object.fromEntries(
        [0, 1, 2].flatMap((n) => [
          [`e6-${n}/a.mjs`, "import './a1.mjs';"],
          [`e6-${n}/a1.mjs`, 'export const = 1;'],
          [`e6-${n}/R.mjs`, "import './m.mjs';"],
          [`e6-${n}/m.mjs`, "import './a.mjs'; import './b.mjs';"],
          [`e6-${n}/b.mjs`, "import './missing-y.mjs';"],
        ]),
      ),
      // e7a/b: a's own unresolvable import comes after its earlier import's failure (Node links
      // requests in order).
      'e7a/R.mjs': "import './a.mjs';",
      'e7a/a.mjs': "import './c.mjs'; import './missing-y.mjs';",
      'e7a/c.mjs': "import './missing-x.mjs';",
      'e7b/R.mjs': "import './a.mjs';",
      'e7b/a.mjs': "import './c.mjs'; import './missing-y.mjs';",
      'e7b/c.mjs': 'export const = 1;',
      // e8: c threw when evaluated (a's import); b still links c and fails on its own import.
      'e8/a.mjs': "import './c.mjs';",
      'e8/b.mjs': "import './c.mjs'; import './missing-y.mjs';",
      'e8/c.mjs': "await null; throw new Error('c-fail');",
      // e5-n: R → a, b where a is prepared by another graph (imported n microtasks earlier).
      ...Object.fromEntries(
        [0, 1].flatMap((n) => [
          [`e5-${n}/a.mjs`, "import './a1.mjs';"],
          [`e5-${n}/a1.mjs`, "import './a2.mjs';"],
          [`e5-${n}/a2.mjs`, "import './missing-x.mjs';"],
          [`e5-${n}/R.mjs`, "import './a.mjs'; import './b.mjs';"],
          [`e5-${n}/b.mjs`, "import './missing-y.mjs';"],
        ]),
      ),
    },
  },
  code: `
    const kind = (e) => e instanceof SyntaxError || e?.code === 'SYNTAX_ERROR' ? 'syntax' : (String(e?.message).match(/missing-[xy]|c-fail/) ?? ['other'])[0];
    const fmt = (r) => (r.status === 'fulfilled' ? 'ok' : kind(r.reason));
    const out = [];
    for (let n = 0; n < 4; n++) {
      const pa = import('./e1-' + n + '/a.mjs');
      for (let i = 0; i < n; i++) await null;
      const pb = import('./e1-' + n + '/b.mjs');
      out.push('e1-' + n + ' ' + (await Promise.allSettled([pa, pb])).map(fmt).join(','));
    }
    for (const k of ['e2', 'e3', 'e4', 'e7a', 'e7b']) {
      out.push(k + ' ' + (await Promise.allSettled([import('./' + k + '/R.mjs')])).map(fmt).join(','));
    }
    for (let n = 0; n < 2; n++) {
      const pa = import('./e5-' + n + '/a.mjs');
      for (let i = 0; i < n; i++) await null;
      const pr = import('./e5-' + n + '/R.mjs');
      out.push('e5-' + n + ' ' + (await Promise.allSettled([pa, pr])).map(fmt).join(','));
    }
    for (let n = 0; n < 3; n++) {
      const pa = import('./e6-' + n + '/a.mjs');
      for (let i = 0; i < n; i++) await null;
      const pr = import('./e6-' + n + '/R.mjs');
      out.push('e6-' + n + ' ' + (await Promise.allSettled([pa, pr])).map(fmt).join(','));
    }
    const e8 = [];
    for (const m of ['a', 'b']) e8.push(fmt((await Promise.allSettled([import('./e8/' + m + '.mjs')]))[0]));
    out.push('e8 ' + e8.join(','));
    console.log(out.join('\\n'));
  `,
  expected: [
    'e1-0 syntax,syntax',
    'e1-1 syntax,syntax',
    'e1-2 syntax,syntax',
    'e1-3 syntax,syntax',
    'e2 missing-x',
    'e3 syntax',
    'e4 missing-x',
    'e7a missing-x',
    'e7b syntax',
    'e5-0 missing-x,missing-x',
    'e5-1 missing-x,missing-x',
    'e6-0 syntax,syntax',
    'e6-1 syntax,syntax',
    'e6-2 syntax,syntax',
    'e8 c-fail,missing-y',
    '',
  ].join('\n'),
};

export default c;
