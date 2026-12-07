import { once } from 'node:events';
// node pdfkit-esm.mjs <out>: pdfkit.cjs's core as ESM (default import; awaits the stream's finish).
import { createWriteStream } from 'node:fs';
import PDFDocument from 'pdfkit';
const out = process.argv[2];
const doc = new PDFDocument({
  info: { Title: 'Probe pdfkit', CreationDate: new Date(Date.UTC(2026, 0, 1)) },
});
const ws = createWriteStream(out);
doc.pipe(ws);
doc.font('Helvetica-Bold').fontSize(24).text('Quarterly report', 50, 50);
doc.font('Times-Roman').fontSize(12).text('Revenue grew 12% in North.');
doc.rect(50, 450, 200, 40).fill('#ff0000');
doc.end();
await once(ws, 'finish');
console.log('wrote', out);
