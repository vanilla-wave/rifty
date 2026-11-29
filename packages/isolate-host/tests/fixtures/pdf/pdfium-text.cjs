// @hyzyla/pdfium 3.0.0 README code: `node pdfium-text.cjs <pdf…>` → one JSON line per file, text per page.
const fs = require('node:fs');
const { PDFiumLibrary } = require('@hyzyla/pdfium');
(async () => {
  const library = await PDFiumLibrary.init();
  for (const file of process.argv.slice(2)) {
    const document = await library.loadDocument(fs.readFileSync(file));
    const pages = [];
    for (const page of document.pages()) pages.push(page.getText());
    console.log(JSON.stringify({ file, pages }));
    document.destroy();
  }
  library.destroy();
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
