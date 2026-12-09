// node past-html-to-docx.cjs <out>: diagnostic, not a route of the table — `html-to-docx.cjs` with
// `structuredClone` (its first guest stop, at load) supplied by the program as a JSON round trip.
// probe-pkg: html-to-docx
// probe-ext: docx
const fs = require('node:fs');
globalThis.structuredClone = (v) => JSON.parse(JSON.stringify(v));
const HTMLtoDOCX = require('html-to-docx');
const out = process.argv[2];
HTMLtoDOCX(fs.readFileSync('fixtures/page.html', 'utf8'), null, {
  createdAt: new Date(Date.UTC(2026, 6, 1)),
  modifiedAt: new Date(Date.UTC(2026, 6, 1)),
}).then((docx) => {
  fs.writeFileSync(out, docx);
  console.log('wrote', out, docx.length > 1000);
});
