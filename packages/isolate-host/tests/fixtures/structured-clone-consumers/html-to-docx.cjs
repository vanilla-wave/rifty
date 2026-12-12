// node html-to-docx.cjs <out>: README way — `HTMLtoDOCX(html, headerHTML, options, footerHTML)` of a
// report page (headings, lists, a table, an image as a data URL), page numbers, landscape off.
// probe-pkg: html-to-docx
// probe-ext: docx
const fs = require('node:fs');
const HTMLtoDOCX = require('html-to-docx');
const out = process.argv[2];
const img = `data:image/png;base64,${fs.readFileSync('fixtures/img.png').toString('base64')}`;
const html = fs
  .readFileSync('fixtures/page.html', 'utf8')
  .replace('src="logo.png"', `src="${img}"`);
HTMLtoDOCX(
  html,
  '<p>ACME — confidential</p>',
  {
    title: 'Quarterly report',
    creator: 'probe',
    createdAt: new Date(Date.UTC(2026, 6, 1)),
    modifiedAt: new Date(Date.UTC(2026, 6, 1)),
    table: { row: { cantSplit: true } },
    footer: true,
    pageNumber: true,
    font: 'Arial',
  },
  '<p>Page</p>',
).then((docx) => {
  fs.writeFileSync(out, docx);
  console.log('wrote', out, docx.constructor.name, docx.length > 1000);
});
