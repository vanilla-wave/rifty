// node xlsx-images.cjs <out>: `addImage` by filename (PNG, JPEG) and by buffer, anchored by range,
// by tl/ext and with a hyperlink; a sheet background image.
const fs = require('node:fs');
const ExcelJS = require('exceljs');
const out = process.argv[2];
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Images');
ws.getCell('A1').value = 'images';
const byName = wb.addImage({ filename: 'fixtures/img.png', extension: 'png' });
const jpg = wb.addImage({ filename: 'fixtures/img.jpg', extension: 'jpeg' });
const byBuffer = wb.addImage({ buffer: fs.readFileSync('fixtures/alpha.png'), extension: 'png' });
ws.addImage(byName, 'B2:D6');
ws.addImage(jpg, { tl: { col: 5, row: 1 }, ext: { width: 64, height: 64 } });
ws.addImage(byBuffer, {
  tl: { col: 1, row: 8 },
  ext: { width: 32, height: 32 },
  hyperlinks: { hyperlink: 'https://example.com', tooltip: 'go' },
});
ws.addBackgroundImage(byName);
wb.xlsx.writeFile(out).then(() => console.log('wrote', out));
