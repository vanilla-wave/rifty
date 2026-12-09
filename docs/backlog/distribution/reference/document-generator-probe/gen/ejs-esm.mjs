// node ejs-esm.mjs <out>: ejs as an ES module — `renderFile` (promise) with an include.
// probe-pkg: ejs
// probe-ext: html
import { writeFileSync } from 'node:fs';
import ejs from 'ejs';
const out = process.argv[2];
const html = await ejs.renderFile('fixtures/report.ejs', {
  title: 'Q2',
  client: { name: 'ACME' },
  date: '2026-07-01',
  rows: [{ region: 'North', revenue: 251.5, owner: 'Ada' }],
  notes: [],
});
writeFileSync(out, html);
console.log('wrote', out, html.length);
