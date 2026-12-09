import type { ParityCase } from '../../src/types.ts';

/**
 * A module exporting `then`: a static import never calls it, `import()` resolves through it as a
 * thenable once (Node 24). The loader must not resolve its internal promises with a namespace
 * (`namespace-box.ts`): a `then` that never calls back hung the import.
 */
const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      'dep.mjs': `export const x = 1; export function then() { console.log('dep then'); }`,
      'tla.mjs': `await null; export const y = 2; export function then() { console.log('tla then'); }`,
      'thenable.mjs': `export function then(resolve) { console.log('thenable'); resolve(42); }`,
    },
  },
  code: `
import { x } from './dep.mjs'
import { y } from './tla.mjs'
const v = await import('./thenable.mjs')
console.log(x, y, v)
`,
  expected: 'thenable\n1 2 42\n',
};

export default c;
