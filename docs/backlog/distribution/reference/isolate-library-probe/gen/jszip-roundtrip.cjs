// node jszip-roundtrip.cjs <out>: JSZip directly — a zip built (folders, DEFLATE level, binary,
// dates fixed), `generateAsync` nodebuffer and `generateNodeStream` to a file; a docx opened,
// its document.xml edited, repacked beside <out>.
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
const out = process.argv[2];
const dir = path.dirname(out);
const date = new Date(Date.UTC(2026, 0, 1));
(async () => {
  const zip = new JSZip();
  zip.file('hello.txt', 'Hello\n', { date });
  zip.folder('img').file('img.png', fs.readFileSync('fixtures/img.png'), { date, binary: true });
  zip.file('data.json', JSON.stringify({ a: 1 }), { date, compression: 'STORE' });
  fs.writeFileSync(
    out,
    await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    }),
  );
  await new Promise((res, rej) =>
    zip
      .generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE' })
      .pipe(fs.createWriteStream(path.join(dir, 'stream.zip')))
      .on('finish', res)
      .on('error', rej),
  );
  const docx = await JSZip.loadAsync(fs.readFileSync('fixtures/sample.docx'));
  console.log(Object.keys(docx.files).sort().join(','));
  const xml = await docx.file('word/document.xml').async('string');
  docx.file('word/document.xml', xml.replace('Quarterly report', 'Edited report'));
  fs.writeFileSync(
    path.join(dir, 'edited.docx'),
    await docx.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
  );
  const back = await JSZip.loadAsync(fs.readFileSync(out));
  console.log(
    await back.file('hello.txt').async('string'),
    (await back.file('img/img.png').async('uint8array')).length,
  );
})();
