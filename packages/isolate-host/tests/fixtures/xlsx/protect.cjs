// node protect.cjs <out>: `worksheet.protect(password, options)` (SHA-512 spin over a random salt)
// on two sheets, the default spinCount and a chosen one, then writeFile to <out>.
const ExcelJS = require('exceljs');
const out = process.argv[2];
const wb = new ExcelJS.Workbook();
const a = wb.addWorksheet('Locked');
a.addRow(['Region', 'Revenue']);
a.addRow(['North', 120]);
const b = wb.addWorksheet('Spin');
b.addRow(['x']);
Promise.all([
  a.protect('s3cret pässwörd ✓', { selectLockedCells: true, formatColumns: true }),
  b.protect('k', { spinCount: 7 }),
])
  .then(() => wb.xlsx.writeFile(out))
  .then(() => console.log('wrote', out))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
