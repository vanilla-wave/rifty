// node pptx-tables.cjs <out>: colspan/rowspan, borders, fills, column widths, autoPage over many rows.
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const pptx = new PptxGenJS();
pptx.addSlide().addTable(
  [
    [
      { text: 'Region', options: { rowspan: 2, fill: { color: 'DDDDDD' }, bold: true } },
      { text: 'Revenue', options: { colspan: 2, align: 'center' } },
    ],
    ['2025', '2026'],
    ['North', { text: '120', options: { color: 'FF0000' } }, '130'],
  ],
  {
    x: 0.5,
    y: 0.5,
    w: 6,
    colW: [2, 2, 2],
    border: { type: 'solid', pt: 1, color: '333333' },
    fontSize: 12,
  },
);
const rows = [['#', 'Name', 'Value']];
for (let i = 1; i <= 60; i++) rows.push([String(i), `Item ${i}`, (i * 1.5).toFixed(2)]);
pptx.addSlide().addTable(rows, {
  x: 0.5,
  y: 0.5,
  w: 8,
  autoPage: true,
  autoPageRepeatHeader: true,
  fontSize: 10,
});
pptx
  .writeFile({ fileName: out })
  .then((n) => console.log('wrote', n, pptx.slides.length, 'slides'));
