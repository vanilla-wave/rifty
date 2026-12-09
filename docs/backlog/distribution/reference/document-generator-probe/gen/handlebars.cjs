// node handlebars.cjs <out>: README way — `Handlebars.compile(source)(data)` of a template read from
// a file, a registered partial, helpers (block and subexpression), `@index`, `with`, escaping.
// probe-pkg: handlebars
// probe-ext: html
const fs = require('node:fs');
const Handlebars = require('handlebars');
const out = process.argv[2];
Handlebars.registerPartial('header', fs.readFileSync('fixtures/header.hbs', 'utf8'));
Handlebars.registerHelper(
  'money',
  (v) => new Handlebars.SafeString(`&euro;${Number(v).toFixed(2)}`),
);
Handlebars.registerHelper('sum', (rows, key) => rows.reduce((a, r) => a + r[key], 0));
Handlebars.registerHelper('odd', (i) => i % 2 === 1);
const template = Handlebars.compile(fs.readFileSync('fixtures/report.hbs', 'utf8'));
const html = template({
  title: 'Quarterly report',
  client: { name: 'ACME <GmbH> & Co', country: 'DE' },
  date: '2026-07-01',
  rows: [
    { region: 'North', revenue: 251.5, owner: 'Ada' },
    { region: 'South', revenue: 196.75, owner: 'Grace "Amazing"' },
    { region: 'East', revenue: 166, owner: "Émilie d'Ch" },
  ],
  notes: ['unaudited', 'EUR'],
  raw: '<b>bold</b>',
});
const pre = Handlebars.precompile('{{#each items}}{{this}},{{/each}}');
fs.writeFileSync(out, html);
console.log('wrote', out, html.length, String(pre).length > 100);
