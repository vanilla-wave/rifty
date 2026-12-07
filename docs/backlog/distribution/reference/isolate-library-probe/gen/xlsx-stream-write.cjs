// node xlsx-stream-write.cjs <out>: `stream.xlsx.WorkbookWriter` to a file, 100 000 rows × 6
// columns (strings through shared strings, numbers, dates, a style), committed row by row.
const ExcelJS = require('exceljs');
const out = process.argv[2];
(async () => {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: out,
    useSharedStrings: true,
    useStyles: true,
  });
  wb.created = new Date(Date.UTC(2026, 0, 1));
  wb.modified = new Date(Date.UTC(2026, 0, 1));
  const ws = wb.addWorksheet('Rows');
  ws.columns = [
    { header: 'id', key: 'id' },
    { header: 'name', key: 'name' },
    { header: 'region', key: 'region' },
    { header: 'amount', key: 'amount', style: { numFmt: '0.00' } },
    { header: 'date', key: 'date' },
    { header: 'flag', key: 'flag' },
  ];
  const regions = ['North', 'South', 'East', 'West'];
  for (let i = 1; i <= 100_000; i++)
    ws.addRow({
      id: i,
      name: `Item ${i}`,
      region: regions[i % 4],
      amount: i * 1.25,
      date: new Date(Date.UTC(2026, 0, 1 + (i % 365))),
      flag: i % 2 === 0,
    }).commit();
  ws.commit();
  await wb.commit();
  console.log('rows', 100_000);
})();
