// node sheetjs-write.cjs <out>: SheetJS `writeFile` of a workbook from arrays/objects (xlsx), and
// `write` to a buffer as xls (BIFF8), ods and csv beside <out>.
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const out = process.argv[2];
const ws = XLSX.utils.aoa_to_sheet([
  ['Region', 'Revenue'],
  ['North', 120],
  ['South', 95],
  ['Total', { t: 'n', f: 'SUM(B2:B3)', v: 215 }],
]);
XLSX.utils.sheet_add_json(ws, [{ a: 1, b: 'x' }], { origin: 'D1' });
const wb = XLSX.utils.book_new();
wb.Props = { Title: 'probe', CreatedDate: new Date(Date.UTC(2026, 0, 1)) };
XLSX.utils.book_append_sheet(wb, ws, 'Revenue');
XLSX.writeFile(wb, out);
for (const bookType of ['xls', 'ods', 'csv']) {
  const buf = XLSX.write(wb, { bookType, type: 'buffer' });
  fs.writeFileSync(path.join(path.dirname(out), `book.${bookType}`), buf);
  console.log(bookType, buf.constructor.name);
}
