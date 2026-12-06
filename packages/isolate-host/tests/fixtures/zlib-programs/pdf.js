// pdfkit 0.17.2 with its default compression, piped to an fs write stream.
const fs = require('node:fs');
require('./lib.js');
const { sha } = require('./lib.js');
const PDFDocument = require('pdfkit');

const doc = new PDFDocument({ info: { CreationDate: new Date() } });
const out = fs.createWriteStream('out/doc.pdf');
doc.pipe(out);
for (let page = 0; page < 3; page++) {
  if (page > 0) doc.addPage();
  for (let i = 0; i < 30; i++)
    doc.text(`Page ${page} row ${i}: ${'lorem ipsum dolor '.repeat(i % 5)}`);
  doc.rect(50, 50, 100 + page * 10, 80).fill('#3a7');
}
doc.end();
out.on('close', () => console.log('out/doc.pdf', sha(fs.readFileSync('out/doc.pdf'))));
