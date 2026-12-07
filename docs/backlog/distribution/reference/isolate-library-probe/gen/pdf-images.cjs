// node pdf-images.cjs <out>: `embedPng` (RGB, RGBA → SMask), `embedJpg`, scaled and rotated draws,
// vector shapes (lines, ellipse, SVG path), opacity.
const fs = require('node:fs');
const { PDFDocument, degrees, rgb } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  const png = await doc.embedPng(fs.readFileSync('fixtures/img.png'));
  const alpha = await doc.embedPng(fs.readFileSync('fixtures/alpha.png'));
  const jpg = await doc.embedJpg(fs.readFileSync('fixtures/img.jpg'));
  const p = doc.addPage();
  p.drawImage(png, { x: 40, y: 600, ...png.scale(2) });
  p.drawImage(alpha, { x: 250, y: 600, width: 64, height: 64, opacity: 0.5 });
  p.drawImage(jpg, { x: 400, y: 600, width: 64, height: 64, rotate: degrees(30) });
  p.drawLine({
    start: { x: 40, y: 500 },
    end: { x: 300, y: 520 },
    thickness: 2,
    color: rgb(0, 0.5, 0),
    dashArray: [4, 2],
  });
  p.drawEllipse({
    x: 400,
    y: 450,
    xScale: 60,
    yScale: 30,
    color: rgb(0.2, 0.2, 0.9),
    borderColor: rgb(0, 0, 0),
    borderWidth: 1,
  });
  p.drawSvgPath('M 0,20 L 100,160 Q 130,200 150,120 C 190,-40 200,200 300,150 L 400,90', {
    x: 40,
    y: 400,
    borderColor: rgb(1, 0, 0),
  });
  console.log('sizes', png.width, png.height, alpha.width, jpg.width, jpg.height);
  fs.writeFileSync(out, await doc.save());
  console.log('wrote', out);
})();
