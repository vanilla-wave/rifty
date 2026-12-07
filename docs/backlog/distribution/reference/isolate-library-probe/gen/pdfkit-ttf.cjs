// node pdfkit-ttf.cjs <out>: `registerFont` of a TTF by path and by buffer, Unicode text, width
// measurement, compression off; chunks collected from the document's 'data' events.
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const out = process.argv[2];
const doc = new PDFDocument({
  compress: false,
  info: { CreationDate: new Date(Date.UTC(2026, 0, 1)) },
});
const chunks = [];
doc.on('data', (c) => chunks.push(c));
doc.on('end', () => {
  fs.writeFileSync(out, Buffer.concat(chunks));
  console.log('wrote', out, chunks.length > 0);
});
doc.registerFont('Roboto', 'fixtures/Roboto-Regular.ttf');
doc.registerFont('RobotoBuf', fs.readFileSync('fixtures/Roboto-Regular.ttf'));
doc.font('Roboto').fontSize(16).text('Ünïcödé — Привет — Ελληνικά');
doc
  .font('RobotoBuf')
  .fontSize(12)
  .text('From a buffer, kerning AV To', { features: ['kern'] });
console.log('width', doc.widthOfString('Привет').toFixed(3), doc.heightOfString('a\nb').toFixed(3));
doc.end();
