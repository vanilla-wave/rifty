// node pdfkit-annotations.cjs <out>: links (external, page-internal), a note, highlight, outlines
// (nested), named destinations, lists, columns, page breaks, document metadata.
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const out = process.argv[2];
const doc = new PDFDocument({
  info: { Title: 'Annotated', Author: 'probe', CreationDate: new Date(Date.UTC(2026, 0, 1)) },
  bufferPages: true,
});
doc.pipe(fs.createWriteStream(out)).on('finish', () => console.log('wrote', out));
const top = doc.outline.addItem('Chapter 1');
top.addItem('Section 1.1');
doc.fontSize(14).text('Visit example', { link: 'https://example.com', underline: true });
doc.link(50, 150, 100, 20, 'https://example.org');
doc.note(50, 200, 20, 20, 'A note');
doc.highlight(50, 230, 100, 15);
doc.addNamedDestination('intro');
doc.list(['one', 'two', ['nested a', 'nested b'], 'three'], 50, 260);
doc.text('Column text. '.repeat(60), 50, 380, {
  columns: 2,
  columnGap: 15,
  height: 200,
  width: 450,
});
doc.addPage();
doc.outline.addItem('Chapter 2');
doc.text('Go to intro', { goTo: 'intro' });
const range = doc.bufferedPageRange();
for (let i = range.start; i < range.start + range.count; i++) {
  doc.switchToPage(i);
  doc.text(`page ${i + 1} of ${range.count}`, 50, 700);
}
doc.flushPages();
doc.end();
