// node uuid-esm.mjs <out>: uuid as an ES module — `v4` (random, ids normalized), `v5`.
// probe-pkg: uuid
// probe-ext: json
import { writeFileSync } from 'node:fs';
import { v4, v5, validate } from 'uuid';
const out = process.argv[2];
const id = v4();
writeFileSync(out, `${JSON.stringify({ id, stable: v5('report', v5.URL) })}\n`);
console.log('wrote', out, validate(id));
