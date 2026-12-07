// node xlsx-stream-read.cjs <out>: `stream.xlsx.WorkbookReader` over a file: worksheets, rows,
// shared strings, as the README's async iteration.
const ExcelJS = require('exceljs');
(async () => {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader('fixtures/sample.xlsx', {
    sharedStrings: 'cache',
    worksheets: 'emit',
    hyperlinks: 'ignore',
    styles: 'cache',
  });
  for await (const ws of reader) {
    for await (const row of ws) console.log(ws.name, row.number, JSON.stringify(row.values));
  }
  console.log('done');
})();
