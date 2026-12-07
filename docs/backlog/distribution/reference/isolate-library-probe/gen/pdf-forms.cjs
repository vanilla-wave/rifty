// node pdf-forms.cjs <out>: an existing AcroForm filled (text, checkbox, dropdown), its fields
// listed, flattened; a form created here (radio group, option list) saved unflattened beside <out>.
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const fixed = new Date(Date.UTC(2026, 0, 1));
  const doc = await PDFDocument.load(fs.readFileSync('fixtures/form.pdf'));
  doc.setModificationDate(fixed);
  const form = doc.getForm();
  console.log(
    form
      .getFields()
      .map((f) => `${f.constructor.name}:${f.getName()}`)
      .join(' '),
  );
  form.getTextField('name').setText('Ada Lovelace');
  form.getCheckBox('agree').check();
  form.getDropdown('region').select('South');
  form.updateFieldAppearances(await doc.embedFont(StandardFonts.Helvetica));
  console.log(
    'values',
    form.getTextField('name').getText(),
    form.getCheckBox('agree').isChecked(),
    form.getDropdown('region').getSelected(),
  );
  form.flatten();
  console.log('after flatten', form.getFields().length);
  fs.writeFileSync(out, await doc.save());
  const created = await PDFDocument.create();
  created.setCreationDate(fixed);
  created.setModificationDate(fixed);
  const page = created.addPage([400, 300]);
  const f = created.getForm();
  const radio = f.createRadioGroup('size');
  radio.addOptionToPage('S', page, { x: 40, y: 200, width: 16, height: 16 });
  radio.addOptionToPage('L', page, { x: 80, y: 200, width: 16, height: 16 });
  radio.select('L');
  const list = f.createOptionList('colors');
  list.addOptions(['red', 'green', 'blue']);
  list.select('green');
  list.addToPage(page, { x: 40, y: 100, width: 120, height: 60 });
  fs.writeFileSync(path.join(path.dirname(out), 'created.pdf'), await created.save());
  console.log('created', f.getFields().length);
})();
