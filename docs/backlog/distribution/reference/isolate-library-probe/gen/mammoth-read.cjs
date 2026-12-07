// node mammoth-read.cjs <out>: mammoth over a docx by path and by buffer: raw text, HTML (with a
// style map), Markdown-free messages; the HTML written to <out>.
const fs = require('node:fs');
const mammoth = require('mammoth');
const out = process.argv[2];
(async () => {
  const raw = await mammoth.extractRawText({ path: 'fixtures/sample.docx' });
  console.log(JSON.stringify(raw.value));
  const html = await mammoth.convertToHtml(
    { buffer: fs.readFileSync('fixtures/sample.docx') },
    { styleMap: ["p[style-name='Heading 1'] => h1.title"] },
  );
  fs.writeFileSync(out, html.value);
  console.log(html.value.length, JSON.stringify(html.messages));
})();
