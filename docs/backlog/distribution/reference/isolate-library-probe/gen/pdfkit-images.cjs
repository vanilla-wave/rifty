// node pdfkit-images.cjs <out>: PNG (RGB; RGBA → decoded through zlib for the SMask), JPEG, by
// path and by buffer, fit/cover/scale options.
const fs = require('node:fs');
const PDFDocument = require('pdfkit');
const out = process.argv[2];
const doc = new PDFDocument({ info: { CreationDate: new Date(Date.UTC(2026, 0, 1)) } });
doc.pipe(fs.createWriteStream(out)).on('finish', () => console.log('wrote', out));
doc.image('fixtures/img.png', 50, 50, { width: 128 });
doc.image(fs.readFileSync('fixtures/alpha.png'), 250, 50, { fit: [64, 64] });
doc.image('fixtures/img.jpg', 50, 250, { cover: [100, 50], align: 'center' });
doc.image(fs.readFileSync('fixtures/img.jpg'), 250, 250, { scale: 4 });
const img = doc.openImage('fixtures/img.png');
console.log('openImage', img.width, img.height);
doc.end();
