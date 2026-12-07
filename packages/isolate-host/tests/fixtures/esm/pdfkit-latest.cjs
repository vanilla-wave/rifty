// node pdfkit-latest.cjs <out>: the library probe's `gen/pdfkit-latest.cjs` as `npm i pdfkit` gives it
// today: `require('pdfkit')` of 0.21.0, which requires fontkit 3.0.0, an ES module package.
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const out = process.argv[2];
const doc = new PDFDocument({
  info: { Title: 'Probe pdfkit', CreationDate: new Date(Date.UTC(2026, 0, 1)) },
});
const ws = fs.createWriteStream(out);
doc.pipe(ws);
doc.font('Helvetica-Bold').fontSize(24).text('Quarterly report', 50, 50);
doc.font('Times-Roman').fontSize(12).text('Revenue grew 12% in North.');
doc.rect(50, 450, 200, 40).fill('#ff0000');
doc.end();
ws.on('finish', () => console.log('wrote', out));
