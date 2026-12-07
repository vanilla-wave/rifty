// node pptx-images.cjs <out>: images as base64 `data:` (PNG, JPEG) and by `path` (local PNG with
// alpha, JPEG), sizing `contain`/`cover`/`crop`, rounding, a hyperlinked image.
const fs = require('node:fs');
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const b64 = (f, mime) => `${mime};base64,${fs.readFileSync(f).toString('base64')}`;
const pptx = new PptxGenJS();
const s = pptx.addSlide();
s.addImage({ data: b64('fixtures/img.png', 'image/png'), x: 0.5, y: 0.5, w: 2, h: 1.5 });
s.addImage({
  data: b64('fixtures/img.jpg', 'image/jpeg'),
  x: 3,
  y: 0.5,
  w: 1,
  h: 1,
  rounding: true,
});
s.addImage({
  path: 'fixtures/alpha.png',
  x: 5,
  y: 0.5,
  w: 1,
  h: 1,
  hyperlink: { url: 'https://example.com' },
});
s.addImage({
  path: 'fixtures/img.jpg',
  x: 0.5,
  y: 3,
  w: 2,
  h: 2,
  sizing: { type: 'contain', w: 2, h: 1 },
});
s.addImage({
  path: 'fixtures/img.png',
  x: 3,
  y: 3,
  w: 2,
  h: 2,
  sizing: { type: 'cover', w: 1, h: 1 },
});
s.addImage({
  path: 'fixtures/img.png',
  x: 6,
  y: 3,
  w: 2,
  h: 2,
  sizing: { type: 'crop', x: 0.2, y: 0.2, w: 1, h: 1 },
});
pptx.writeFile({ fileName: out }).then((n) => console.log('wrote', n));
