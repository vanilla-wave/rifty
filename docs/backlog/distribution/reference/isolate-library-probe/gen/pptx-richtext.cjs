// node pptx-richtext.cjs <out>: text runs, bullets (numbered, nested), line breaks, hyperlinks,
// fonts, shadow, vertical text, autofit, a shape with text.
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const pptx = new PptxGenJS();
const s = pptx.addSlide();
s.addText(
  [
    { text: 'Bold ', options: { bold: true } },
    { text: 'italic ', options: { italic: true, color: '0000FF' } },
    { text: 'link', options: { hyperlink: { url: 'https://example.com', tooltip: 'go' } } },
    { text: 'Line two', options: { breakLine: true, fontFace: 'Arial', fontSize: 20 } },
    { text: 'Bullet', options: { bullet: true } },
    { text: 'Numbered', options: { bullet: { type: 'number' }, indentLevel: 1 } },
    { text: 'Ünïcödé — 中文', options: { bullet: { code: '2605' } } },
  ],
  {
    x: 0.5,
    y: 0.5,
    w: 8,
    h: 3,
    valign: 'top',
    shadow: { type: 'outer', blur: 3, offset: 2, angle: 45, color: '000000', opacity: 0.4 },
  },
);
s.addText('Vertical', { x: 8.5, y: 0.5, w: 1, h: 3, vert: 'vert270' });
s.addText('fit', { x: 0.5, y: 4, w: 2, h: 0.5, fit: 'shrink', fontSize: 40 });
s.addShape(pptx.ShapeType.roundRect, {
  x: 3,
  y: 4,
  w: 3,
  h: 1,
  fill: { color: 'FFCC00' },
  line: { color: '000000', width: 2, dashType: 'dash' },
  rectRadius: 0.2,
});
s.addText('in shape', {
  shape: pptx.ShapeType.ellipse,
  x: 6.5,
  y: 4,
  w: 2,
  h: 1,
  fill: { color: 'CCFFCC' },
  align: 'center',
});
pptx.writeFile({ fileName: out }).then((n) => console.log('wrote', n));
