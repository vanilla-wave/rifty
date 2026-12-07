// node xlsx-csv.cjs <out>: csv.writeFile with options (delimiter, quoting, dateFormat, BOM),
// csv.readFile with parser options, csv.writeBuffer, csv.read from a stream.
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const out = process.argv[2];
const dir = path.dirname(out);
(async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  ws.addRow(['name', 'amount', 'date', 'note']);
  ws.addRow(['Ünïcödé', 12.5, new Date(Date.UTC(2026, 0, 2)), 'a;b "q"']);
  ws.addRow(['plain', -3, new Date(Date.UTC(2026, 5, 7)), '']);
  await wb.csv.writeFile(out, {
    dateFormat: 'YYYY-MM-DD',
    dateUTC: true,
    formatterOptions: { delimiter: ';', quoteColumns: true, writeBOM: true },
  });
  fs.writeFileSync(path.join(dir, 'buffer.csv'), await wb.csv.writeBuffer({ dateUTC: true }));
  const back = new ExcelJS.Workbook();
  const ws2 = await back.csv.readFile(out, {
    parserOptions: { delimiter: ';' },
    dateFormats: ['YYYY-MM-DD'],
  });
  console.log('readFile', JSON.stringify(ws2.getSheetValues()));
  const viaStream = new ExcelJS.Workbook();
  const ws3 = await viaStream.csv.read(fs.createReadStream(path.join(dir, 'buffer.csv')));
  console.log('read', ws3.rowCount, JSON.stringify(ws3.getRow(2).values));
})();
