// node ejs.cjs <out>: README way — `ejs.renderFile(template, data, options)` with an `include`,
// loops, escaping and raw output; also `ejs.compile` of a string and `ejs.render`.
// probe-pkg: ejs
// probe-ext: html
const fs = require('node:fs');
const ejs = require('ejs');
const out = process.argv[2];
const data = {
  title: 'Quarterly report',
  client: { name: 'ACME <GmbH> & Co' },
  date: '2026-07-01',
  rows: [
    { region: 'North', revenue: 251.5, owner: 'Ada' },
    { region: 'South', revenue: 196.75, owner: 'Grace "Amazing"' },
    { region: 'East', revenue: 166, owner: "Émilie d'Ch" },
  ],
  notes: ['unaudited', 'EUR'],
};
ejs.renderFile('fixtures/report.ejs', data, { rmWhitespace: false }, (err, html) => {
  if (err) throw err;
  const line = ejs.compile('<%= n %> item<%= n === 1 ? "" : "s" %>')({ n: 3 });
  const more = ejs.render(
    '<%_ for (const k of Object.keys(o)) { _%>\n<%= k %>=<%= o[k] %>\n<%_ } _%>',
    { o: { a: 1, b: '<x>' } },
  );
  fs.writeFileSync(out, `${html}\n<!-- ${line} -->\n${more}`);
  console.log('wrote', out, html.length, line);
});
