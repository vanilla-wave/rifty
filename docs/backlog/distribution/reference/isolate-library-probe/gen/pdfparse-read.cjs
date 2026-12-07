// node pdfparse-read.cjs <out>: pdf-parse 2 (`PDFParse`, pdf.js inside) over a PDF's bytes:
// text per page and info.
const fs = require('node:fs');
const { PDFParse } = require('pdf-parse');
(async () => {
  const parser = new PDFParse({ data: fs.readFileSync('fixtures/text.pdf') });
  const text = await parser.getText();
  console.log(text.total, JSON.stringify(text.pages.map((p) => p.text)));
  const info = await parser.getInfo();
  console.log(info.total, JSON.stringify(info.info?.Producer));
  await parser.destroy();
})();
