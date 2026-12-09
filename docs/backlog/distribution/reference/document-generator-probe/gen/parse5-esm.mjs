// node parse5-esm.mjs <out>: parse5 as an ES module — `parse`, `serialize`.
// probe-pkg: parse5
// probe-ext: html
import { readFileSync, writeFileSync } from 'node:fs';
import { parse, serialize } from 'parse5';
const out = process.argv[2];
const doc = parse(readFileSync('fixtures/page.html', 'utf8'));
writeFileSync(out, serialize(doc));
console.log('wrote', out, doc.childNodes.length);
