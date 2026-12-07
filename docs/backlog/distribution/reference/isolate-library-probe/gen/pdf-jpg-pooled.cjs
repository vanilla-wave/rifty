// node pdf-jpg-pooled.cjs <out>: `embedJpg(fs.readFileSync(f))` of a JPEG under 4 KiB read after
// another small file. pdf-lib reads `new DataView(bytes.buffer)` from offset 0
// (JpegEmbedder.js:41-43): in Node a small read is a slice of the Buffer pool, so the second one
// starts past offset 0 and the SOI check sees the first file's bytes.
const fs = require('node:fs');
const { PDFDocument } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const logo = fs.readFileSync('fixtures/alpha.png');
  const bytes = fs.readFileSync('fixtures/small.jpg');
  console.log('byteOffset', logo.byteOffset, bytes.byteOffset, bytes.buffer.byteLength);
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  try {
    const jpg = await doc.embedJpg(bytes);
    doc.addPage().drawImage(jpg, { x: 10, y: 10 });
    console.log('embedded', jpg.width, jpg.height);
  } catch (e) {
    console.log('refused', e.message);
  }
  fs.writeFileSync(out, await doc.save());
})();
