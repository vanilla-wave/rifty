// node pdfkit.cjs <out>: the README way — `doc.pipe(fs.createWriteStream(out))`, the bundled
// standard fonts (AFM files read from node_modules), text with options, vector graphics, `end()`.
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const out = process.argv[2];
const doc = new PDFDocument({
  info: { Title: 'Probe pdfkit', CreationDate: new Date(Date.UTC(2026, 0, 1)) },
});
const ws = fs.createWriteStream(out);
doc.pipe(ws);
doc.font('Helvetica-Bold').fontSize(24).text('Quarterly report', 50, 50);
doc
  .font('Times-Roman')
  .fontSize(12)
  .text('Revenue grew 12% in North. '.repeat(20), { width: 400, align: 'justify' });
doc.font('Courier-Oblique').text('monospace', { underline: true });
doc
  .moveTo(50, 400)
  .lineTo(300, 420)
  .bezierCurveTo(350, 300, 400, 500, 500, 400)
  .lineWidth(2)
  .stroke('#0000ff');
doc.rect(50, 450, 200, 40).fillAndStroke('#ff0000', '#000000');
doc.circle(400, 500, 40).fillOpacity(0.5).fill('green');
doc.linearGradient(50, 550, 250, 550).stop(0, 'yellow').stop(1, 'red');
doc
  .rect(50, 550, 200, 30)
  .fill(doc.linearGradient(50, 550, 250, 550).stop(0, 'yellow').stop(1, 'red'));
doc.addPage().font('Symbol').text('abc').font('ZapfDingbats').text('abc');
doc.end();
ws.on('finish', () => console.log('wrote', out));
