// node pdf-modify.cjs <out>: load an existing PDF, draw on its page, insert/remove/rotate pages,
// `copyPages` merge of two documents, `embedPage`, an attachment, metadata, saved without
// object streams; a second save of the loaded file as base64.
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts, degrees } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const fixed = new Date(Date.UTC(2026, 0, 1));
  const a = await PDFDocument.load(fs.readFileSync('fixtures/text.pdf'), { updateMetadata: false });
  const b = await PDFDocument.load(fs.readFileSync('fixtures/form.pdf'), { updateMetadata: false });
  console.log('loaded', a.getPageCount(), b.getPageCount(), a.getPage(0).getSize().width);
  const font = await a.embedFont(StandardFonts.TimesRoman);
  a.getPage(0).drawText('stamped', { x: 200, y: 20, size: 10, font });
  a.getPage(1).setRotation(degrees(90));
  const [copied] = await a.copyPages(b, [0]);
  a.addPage(copied);
  a.insertPage(0, [300, 300]).drawText('cover', { x: 20, y: 250, size: 18, font });
  const embedded = await a.embedPage(a.getPage(1), { left: 0, bottom: 0, right: 200, top: 300 });
  a.addPage([300, 400]).drawPage(embedded, { x: 10, y: 10, xScale: 0.5, yScale: 0.5 });
  a.removePage(2);
  await a.attach(Buffer.from('a,b\n1,2\n'), 'data.csv', {
    mimeType: 'text/csv',
    description: 'data',
    creationDate: fixed,
    modificationDate: fixed,
  });
  a.setTitle('Merged');
  a.setAuthor('probe');
  a.setKeywords(['a', 'b']);
  a.setCreationDate(fixed);
  a.setModificationDate(fixed);
  console.log(
    'pages',
    a.getPageCount(),
    a
      .getPages()
      .map((p) => p.getRotation().angle)
      .join(','),
  );
  fs.writeFileSync(out, await a.save({ useObjectStreams: false, updateFieldAppearances: false }));
  const merged = await PDFDocument.create();
  merged.setCreationDate(fixed);
  merged.setModificationDate(fixed);
  for (const src of [a, b])
    for (const p of await merged.copyPages(src, src.getPageIndices())) merged.addPage(p);
  fs.writeFileSync(
    path.join(path.dirname(out), 'merged.pdf'),
    Buffer.from(await merged.saveAsBase64(), 'base64'),
  );
  console.log('merged', merged.getPageCount());
})();
