// node marked-esm.mjs <out>: marked as an ES module — `marked.parse` of a report.
// probe-pkg: marked
// probe-ext: html
import { readFileSync, writeFileSync } from 'node:fs';
import { marked } from 'marked';
const out = process.argv[2];
const html = await marked.parse(readFileSync('fixtures/report.md', 'utf8'), { async: true });
writeFileSync(out, html);
console.log('wrote', out, html.length);
