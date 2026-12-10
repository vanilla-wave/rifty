// node epub-gen-memory.cjs <out>: README way — `require('epub-gen-memory').default(options,
// chapters)` → Buffer: EPUB 3, a fixed date, a cover given as a `File` of PNG bytes, three
// chapters of HTML (headings, a list, a table), TOC; written to a file.
// probe-pkg: epub-gen-memory
// probe-ext: epub
const fs = require('node:fs');
const epub = require('epub-gen-memory').default;
const out = process.argv[2];
const page = fs.readFileSync('fixtures/page.html', 'utf8');
const body = page
  .slice(page.indexOf('<body>') + 6, page.indexOf('</body>'))
  .replace(/<img[^>]*>/, '');
epub(
  {
    title: 'Quarterly report',
    author: ['Ada Lovelace', 'Grace Hopper'],
    publisher: 'probe',
    date: '2026-07-01',
    lang: 'en',
    cover: new File([fs.readFileSync('fixtures/img.png')], 'cover.png', { type: 'image/png' }),
    css: 'body { font-family: serif } table { border-collapse: collapse }',
  },
  [
    {
      title: 'Summary',
      content:
        '<p>Revenue grew <strong>12%</strong> in North.</p><ul><li>North</li><li>South</li></ul>',
    },
    { title: 'Details', content: body },
    { title: 'Ünïcödé ✓', content: '<p>Entities &amp; symbols — €, ✓, 漢字.</p>' },
  ],
).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log('wrote', out, buf.constructor.name, buf.length > 1000);
});
