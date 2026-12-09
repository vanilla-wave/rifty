import { readFileSync } from 'node:fs';
import type { ParityCase } from '../../src/types.ts';

/**
 * Deep equality verdicts per value shape (`assert.deep*Equal`, `util.isDeepStrictEqual`,
 * `assert.partialDeepStrictEqual`): the one shapes table, also run by the isolate host and the
 * browser-unit lane (`packages/runtime-js/tests/fixtures/deep-equal/shapes.cjs`).
 */
const c: ParityCase = {
  code: readFileSync(
    new URL(
      '../../../../packages/runtime-js/tests/fixtures/deep-equal/shapes.cjs',
      import.meta.url,
    ),
    'utf8',
  ),
};

export default c;
