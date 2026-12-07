// node xlsx-protect.cjs <out>: `worksheet.protect(password, options)` (sha512 key derivation).
const ExcelJS = require('exceljs');
const out = process.argv[2];
(async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Locked');
  ws.getCell('A1').value = 'locked';
  await ws.protect('secret', { selectLockedCells: true, spinCount: 1000 });
  await wb.xlsx.writeFile(out);
  console.log('wrote', out);
})();
