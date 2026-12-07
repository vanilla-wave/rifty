// node pdfkit-latest.cjs <out>: pdfkit.cjs's core on pdfkit 0.21.0, npm's latest (2026-12-07),
// installed here as pdfmake's own copy (by path: pdfmake's `exports` hides it); it requires
// fontkit 3.0.0, an ES module package.
// probe-deps: pdfmake
const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require(path.resolve('node_modules/pdfmake/node_modules/pdfkit/js/pdfkit.js'));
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
