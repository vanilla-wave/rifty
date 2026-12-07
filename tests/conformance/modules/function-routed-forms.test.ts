import { describe, expect, it } from 'vitest';
import { ROUTED_FORMS } from '../../../packages/runtime-js/src/module-loader/function-construct-sites.ts';
import { ROUTED_FORM_ROWS } from '../../../tools/node-parity-runner/cases/modules/function-import-base-across-modules.case.ts';

// ADR-0171 §Corrections 2026-12-07: the routed forms are one list in code; parity
// `modules/function-import-base-across-modules` runs a CJS and an ESM row per name against Node.
describe('routed Function forms', () => {
  it('every routed form has a parity row, and every row names a routed form', () => {
    expect(Object.keys(ROUTED_FORM_ROWS)).toEqual(ROUTED_FORMS.map(([name]) => name));
  });
});
