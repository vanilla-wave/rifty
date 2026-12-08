// node sheetjs-read.cjs <out>: SheetJS `readFile` of an xlsx (dates as Date), sheet_to_json /
// sheet_to_csv, formulae, merges; CSV of the first sheet written to <out>.
const XLSX = require('xlsx');
const fs = require('node:fs');
const out = process.argv[2];
const wb = XLSX.readFile('fixtures/sample.xlsx', { cellDates: true, cellFormula: true });
const ws = wb.Sheets[wb.SheetNames[0]];
console.log(wb.SheetNames.join(','), ws['!ref'], JSON.stringify(ws['!merges']));
console.log(JSON.stringify(XLSX.utils.sheet_to_json(ws, { raw: false, dateNF: 'yyyy-mm-dd' })));
console.log(JSON.stringify(XLSX.utils.sheet_to_formulae(ws)));
fs.writeFileSync(out, XLSX.utils.sheet_to_csv(ws));
