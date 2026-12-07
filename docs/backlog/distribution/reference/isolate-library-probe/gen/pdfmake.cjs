// node pdfmake.cjs <out>: pdfmake 0.3 in Node as its README — Roboto from the package, a document
// definition (styles, columns, a table, a list, an image by path, header/footer), `write(out)`.
const pdfmake = require('pdfmake');
const Roboto = require('pdfmake/fonts/Roboto');
const out = process.argv[2];
pdfmake.addFonts(Roboto);
pdfmake.setUrlAccessPolicy(() => false);
const dd = {
  info: { title: 'Probe pdfmake', creationDate: new Date(Date.UTC(2026, 0, 1)) },
  header: (page, count) => ({
    text: `page ${page} / ${count}`,
    alignment: 'right',
    margin: [0, 10, 20, 0],
  }),
  content: [
    { text: 'Quarterly report', style: 'h1' },
    {
      columns: [
        { text: 'Left column text. '.repeat(10) },
        { text: 'Right column, Ünïcödé Привет', italics: true },
      ],
    },
    {
      table: {
        headerRows: 1,
        widths: ['*', 'auto'],
        body: [
          ['Region', 'Revenue'],
          ['North', '120'],
          [{ text: 'South', bold: true }, '95'],
        ],
      },
      layout: 'lightHorizontalLines',
      margin: [0, 10],
    },
    { ul: ['one', 'two', { ol: ['a', 'b'] }] },
    { image: 'fixtures/img.png', width: 64 },
    { text: 'link', link: 'https://example.com', pageBreak: 'after' },
    { qr: 'https://example.com', fit: 80 },
    { canvas: [{ type: 'rect', x: 0, y: 0, w: 100, h: 20, color: '#ff0000' }] },
  ],
  styles: { h1: { fontSize: 22, bold: true } },
};
pdfmake
  .createPdf(dd)
  .write(out)
  .then(() => console.log('wrote', out));
