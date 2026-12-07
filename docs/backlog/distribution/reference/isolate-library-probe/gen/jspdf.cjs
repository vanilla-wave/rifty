// node jspdf.cjs <out>: jsPDF in Node — text, fonts, shapes, PNG/JPEG by data, a custom TTF via
// the VFS, a link, a second page; `output('arraybuffer')` written with fs, `save()` beside <out>.
const fs = require('node:fs');
const path = require('node:path');
const { jsPDF } = require('jspdf');
const out = process.argv[2];
const doc = new jsPDF({ unit: 'pt', format: 'a4' });
doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
doc.setFileId('0123456789ABCDEF0123456789ABCDEF');
doc.setProperties({ title: 'Probe jsPDF', author: 'probe' });
doc.setFont('helvetica', 'bold').setFontSize(24).text('Quarterly report', 40, 60);
doc
  .setFont('times', 'normal')
  .setFontSize(12)
  .text(doc.splitTextToSize('Revenue grew 12% in North. '.repeat(10), 400), 40, 90);
doc.setDrawColor(255, 0, 0).setLineWidth(2).line(40, 200, 300, 220);
doc.setFillColor(0, 128, 0).rect(40, 240, 100, 40, 'FD');
doc.circle(250, 260, 20, 'S');
doc.addImage(fs.readFileSync('fixtures/img.png').toString('base64'), 'PNG', 40, 300, 64, 48);
doc.addImage(new Uint8Array(fs.readFileSync('fixtures/img.jpg')), 'JPEG', 140, 300, 48, 48);
doc.addFileToVFS(
  'Roboto-Regular.ttf',
  fs.readFileSync('fixtures/Roboto-Regular.ttf').toString('binary'),
);
doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
doc.setFont('Roboto').text('Привет Ünïcödé', 40, 400);
doc.textWithLink('example', 40, 430, { url: 'https://example.com' });
doc.addPage().text('Page two', 40, 60);
console.log('pages', doc.getNumberOfPages(), doc.getTextWidth('abc').toFixed(3));
fs.writeFileSync(out, Buffer.from(doc.output('arraybuffer')));
doc.save(path.join(path.dirname(out), 'saved.pdf'));
console.log('wrote', out);
