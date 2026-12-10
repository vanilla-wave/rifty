import type { ParityCase } from '../../src/types.ts';
import {
  TLA_DECLARATION_END_ENTRY,
  TLA_DECLARATION_END_FILES,
} from './esm-tla-declaration-end-programs.ts';

/** A top-level `await` ending where an export's declaration ends (`esm-tla-declaration-end-programs.ts`). */
const c: ParityCase = {
  kind: 'esm',
  setup: { files: TLA_DECLARATION_END_FILES },
  code: TLA_DECLARATION_END_ENTRY,
};

export default c;
