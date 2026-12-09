// node html-to-docx-esm.mjs <out>: html-to-docx as an ES module — `HTMLtoDOCX(html)`.
// probe-pkg: html-to-docx
// probe-ext: docx
import { readFileSync, writeFileSync } from 'node:fs';
import HTMLtoDOCX from 'html-to-docx';
const out = process.argv[2];
const docx = await HTMLtoDOCX(readFileSync('fixtures/page.html', 'utf8'), null, {
  createdAt: new Date(Date.UTC(2026, 6, 1)),
  modifiedAt: new Date(Date.UTC(2026, 6, 1)),
});
writeFileSync(out, docx);
console.log('wrote', out, docx.length > 1000);
