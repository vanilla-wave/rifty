// node pdf-fonts.cjs <out>: the 14 standard fonts, a custom TTF through @pdf-lib/fontkit (subset
// and full), text widths measured, multiline text, WinAnsi refusal of a non-Latin glyph.
const fs = require('node:fs');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const out = process.argv[2];
(async () => {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.registerFontkit(fontkit);
  const page = doc.addPage([595, 842]);
  let y = 800;
  for (const name of Object.values(StandardFonts)) {
    const f = await doc.embedFont(name);
    const text = name === 'Symbol' ? 'αβγ' : name === 'ZapfDingbats' ? '✓✔' : `${name} 123`;
    page.drawText(text, { x: 40, y, size: 12, font: f });
    console.log(name, f.widthOfTextAtSize(text, 12).toFixed(3));
    y -= 20;
  }
  const ttf = fs.readFileSync('fixtures/Roboto-Regular.ttf');
  const sub = await doc.embedFont(ttf, { subset: true });
  const full = await doc.embedFont(ttf);
  page.drawText('Roboto subset Ünïcödé Привет', {
    x: 40,
    y: 480,
    size: 14,
    font: sub,
    color: rgb(0, 0, 0.6),
  });
  page.drawText('Roboto full line one\nline two', {
    x: 40,
    y: 440,
    size: 12,
    font: full,
    lineHeight: 14,
  });
  console.log(
    'roboto',
    sub.widthOfTextAtSize('Привет', 14).toFixed(3),
    sub.heightAtSize(14).toFixed(3),
  );
  try {
    page.drawText('Привет', { font: await doc.embedFont(StandardFonts.Helvetica) });
  } catch (e) {
    console.log('winansi', e.constructor.name, e.message);
  }
  fs.writeFileSync(out, await doc.save());
  console.log('wrote', out);
})();
