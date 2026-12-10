// node date-fns-esm.mjs <out>: date-fns as an ES module — `addMonths`, `format` with a locale.
// probe-pkg: date-fns
// probe-ext: txt
import { writeFileSync } from 'node:fs';
import { addMonths, format } from 'date-fns';
import { de } from 'date-fns/locale';
const out = process.argv[2];
const start = new Date(2026, 0, 15);
const lines = Array.from({ length: 6 }, (_, i) =>
  format(addMonths(start, i), 'PPPP', { locale: de }),
);
writeFileSync(out, `${lines.join('\n')}\n`);
console.log('wrote', out, lines.length);
