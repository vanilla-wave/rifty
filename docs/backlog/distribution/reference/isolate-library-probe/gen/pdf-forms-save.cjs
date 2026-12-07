// node pdf-forms-save.cjs <out>: the shortest form fill — set a text field, check a box, `save()`
// (no explicit appearance update, no flatten).
const fs = require('node:fs');
const { PDFDocument } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const doc = await PDFDocument.load(fs.readFileSync('fixtures/form.pdf'));
  doc.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
  const form = doc.getForm();
  form.getTextField('name').setText('Ada Lovelace');
  form.getCheckBox('agree').check();
  fs.writeFileSync(out, await doc.save());
  console.log('wrote', out);
})();
