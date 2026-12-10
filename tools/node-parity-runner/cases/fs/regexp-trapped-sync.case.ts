import matrix from './link-walk-matrix.case.ts';
import { regexpTrapped } from './regexp-trapped.ts';

/** Every cell of `link-walk-matrix`, its op call under `regexp-trapped`'s traps. */
export default regexpTrapped(matrix, 'OPS[op](p,d)');
