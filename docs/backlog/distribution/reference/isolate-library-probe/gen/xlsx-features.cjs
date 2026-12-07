// node xlsx-features.cjs <out>: styles and number formats, merged cells, data validation,
// conditional formatting, formulas (plain, shared, array), defined names, autofilter, freeze panes,
// hyperlinks, notes, a table, rich text, page setup, column/row properties.
const ExcelJS = require('exceljs');
const out = process.argv[2];
const wb = new ExcelJS.Workbook();
wb.creator = 'probe';
wb.created = new Date(Date.UTC(2026, 0, 1));
wb.modified = new Date(Date.UTC(2026, 0, 1));
const ws = wb.addWorksheet('Data', {
  views: [{ state: 'frozen', ySplit: 1 }],
  pageSetup: { orientation: 'landscape', fitToPage: true },
});
ws.columns = [
  { header: 'Region', key: 'r', width: 14 },
  { header: 'Amount', key: 'a', width: 12, style: { numFmt: '#,##0.00' } },
  { header: 'Date', key: 'd', width: 14, style: { numFmt: 'yyyy-mm-dd' } },
  { header: 'Share', key: 's', width: 10 },
];
const rows = [
  ['North', 1234.5, new Date(Date.UTC(2026, 0, 2))],
  ['South', -95, new Date(Date.UTC(2026, 1, 3))],
  ['East', 0.25, new Date(Date.UTC(2026, 2, 4))],
];
for (const [r, a, d] of rows) ws.addRow({ r, a, d });
ws.getCell('D2').value = { formula: 'B2/SUM($B$2:$B$4)', result: 1.0 };
ws.fillFormula('D3:D4', 'B3/SUM($B$2:$B$4)', [0, 0]);
ws.getCell('D2').numFmt = '0.0%';
ws.getCell('B6').value = { formula: 'SUM(B2:B4)', result: 1139.75 };
ws.fillFormula('E2:E4', 'B2*2', [2469, -190, 0.5], 'array');
ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Arial', size: 12 };
ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF003366' } };
ws.getRow(1).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
ws.getCell('A2').border = {
  top: { style: 'thin' },
  left: { style: 'double', color: { argb: 'FFFF0000' } },
  bottom: { style: 'dashed' },
  right: { style: 'medium' },
};
ws.mergeCells('A8:D8');
ws.getCell('A8').value = {
  richText: [
    { text: 'Merged ', font: { bold: true } },
    { text: 'rich', font: { italic: true, color: { argb: 'FF00AA00' } } },
  ],
};
ws.getCell('A9').value = { text: 'link', hyperlink: 'https://example.com', tooltip: 'go' };
ws.getCell('A10').note = 'A note';
ws.getCell('F2').dataValidation = {
  type: 'list',
  allowBlank: true,
  formulae: ['"North,South,East"'],
  showErrorMessage: true,
  errorTitle: 'bad',
  error: 'pick one',
};
ws.getCell('F3').dataValidation = { type: 'whole', operator: 'between', formulae: [1, 10] };
ws.addConditionalFormatting({
  ref: 'B2:B4',
  rules: [
    {
      type: 'cellIs',
      operator: 'lessThan',
      formulae: [0],
      style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } },
    },
    { type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } },
  ],
});
ws.addConditionalFormatting({
  ref: 'D2:D4',
  rules: [
    {
      type: 'colorScale',
      cfvo: [{ type: 'min' }, { type: 'max' }],
      color: [{ argb: 'FFF8696B' }, { argb: 'FF63BE7B' }],
    },
  ],
});
ws.autoFilter = 'A1:C4';
wb.definedNames.add("'Data'!$B$2:$B$4", 'Amounts');
ws.getCell('B7').value = { formula: 'SUM(Amounts)', result: 1139.75 };
ws.getColumn('C').hidden = false;
ws.getRow(5).height = 30;
const t = wb.addWorksheet('Table');
t.addTable({
  name: 'Sales',
  ref: 'A1',
  headerRow: true,
  totalsRow: true,
  style: { theme: 'TableStyleMedium2', showRowStripes: true },
  columns: [
    { name: 'Item', totalsRowLabel: 'Total' },
    { name: 'Qty', totalsRowFunction: 'sum' },
  ],
  rows: [
    ['a', 1],
    ['b', 2],
  ],
});
wb.xlsx.writeFile(out).then(() => console.log('wrote', out));
