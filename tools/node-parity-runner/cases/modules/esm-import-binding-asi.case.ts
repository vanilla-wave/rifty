import type { ParityCase } from '../../src/types.ts';

/**
 * An imported binding that starts a statement after a line without `;` (ASI): the loader's
 * `(ns().name)` rewrite must not continue the previous line as a call (nanoid 5's shape, backlog
 * `runtime-js/esm-import-binding-asi`). In a statement list (module, block, `case`, static block)
 * and as a lone `if`/`else`/loop body, where a `;` would end that body.
 */
const c: ParityCase = {
  kind: 'esm',
  setup: {
    files: {
      'lib.mjs':
        'export const box = { n: 0, add(k) { this.n += k; return this.n } }; export default 7;',
    },
  },
  code: `
import { box } from './lib.mjs'
import seven from './lib.mjs'
import * as ns from './lib.mjs'
let a
a = String(1)
box.add(1)
const rows = [a]
{
  const b = rows.length
  box.add(b)
}
switch (a) {
  case '1':
    rows.push('case')
    box.add(1)
}
class K {
  static {
    rows.push('static')
    box.add(1)
  }
}
if (rows.length > 1)
  box.add(1)
else
  box.add(100)
for (let i = 0; i < 2; i++) box.add(1)
const s = rows.join(',')
seven.toFixed
ns.box.add(1)
console.log(s, box.n, seven, typeof K)
`,
  expected: '1,case,static 8 7 function\n',
};

export default c;
