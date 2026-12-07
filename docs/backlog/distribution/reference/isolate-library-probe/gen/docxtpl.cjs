// node docxtpl.cjs <out>: docxtemplater over PizZip — a docx template's tags and loop filled,
// written with `generate({ type: 'nodebuffer', compression: 'DEFLATE' })`.
const fs = require('node:fs');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const out = process.argv[2];
const zip = new PizZip(fs.readFileSync('fixtures/template.docx'));
const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
doc.render({
  name: 'Ada',
  rows: [
    { region: 'North', revenue: 120 },
    { region: 'South', revenue: 95 },
  ],
});
fs.writeFileSync(out, doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log('wrote', out, JSON.stringify(doc.getFullText()));
