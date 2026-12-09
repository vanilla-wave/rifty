import type { ParityCase } from '../../src/types.ts';

/** `import { aborted } from 'node:util'` links (pnpm 11's `dist/pnpm.mjs` named import). */
const c: ParityCase = {
  kind: 'esm',
  code: `
    import { aborted } from 'node:util';
    import util from 'node:util';
    console.log(typeof aborted, aborted === util.aborted);
    await aborted(AbortSignal.abort(), {});
    console.log('resolved');
  `,
};

export default c;
