// node xmlbuilder.cjs <out>: README way — `builder.create(root, xmldec)` chained `ele`/`att`/`txt`/
// `com`/`dat`/`up`, then `end({ pretty: true })`; an Atom-like feed of report entries.
// probe-pkg: xmlbuilder
// probe-ext: xml
const fs = require('node:fs');
const builder = require('xmlbuilder');
const out = process.argv[2];
const feed = builder
  .create('feed', { version: '1.0', encoding: 'UTF-8' })
  .att('xmlns', 'http://www.w3.org/2005/Atom');
feed.ele('title', 'Quarterly reports').up().ele('updated', '2026-07-01T00:00:00Z');
feed.com(' generated ');
for (const [region, revenue] of [
  ['North', 251.5],
  ['South', 196.75],
  ['East <&>', 166],
]) {
  const e = feed.ele('entry');
  e.ele('title', { type: 'text' }, `Report ${region}`);
  e.ele('content', { type: 'html' }).dat(`<p>Revenue ${revenue}</p>`);
  e.ele('category', { term: region.toLowerCase() });
}
const xml = feed.end({ pretty: true, indent: '  ' });
const obj = builder
  .create({ report: { '@id': 'q2', region: [{ '#text': 'North' }, { '#text': 'South' }] } })
  .end();
fs.writeFileSync(out, `${xml}\n<!-- ${obj} -->\n`);
console.log('wrote', out, xml.length, obj.length);
