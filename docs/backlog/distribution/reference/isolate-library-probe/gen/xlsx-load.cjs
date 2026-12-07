// node xlsx-load.cjs <out>: `xlsx.load` of a workbook's bytes and `xlsx.readFile`, values read
// back (number, date, formula, merge), modified and written again.
const fs = require('node:fs');
const ExcelJS = require('exceljs');
const out = process.argv[2];
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(fs.readFileSync('fixtures/sample.xlsx'));
  const ws = wb.getWorksheet('Revenue');
  console.log(wb.worksheets.map((w) => w.name).join(','), ws.rowCount, ws.columnCount);
  console.log(
    JSON.stringify([
      ws.getCell('B3').value,
      ws.getCell('C2').value,
      ws.getCell('B4').value,
      ws.getCell('A6').isMerged,
    ]),
  );
  ws.getCell('D2').value = 'added';
  await wb.xlsx.writeFile(out);
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.readFile(out);
  console.log('readFile', wb2.getWorksheet('Revenue').getCell('D2').value);
})();
