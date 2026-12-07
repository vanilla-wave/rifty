// node pdf-forms.cjs out/<filled|flat>.pdf: a form (text, checkbox, radio, dropdown, option list)
// made, filled, saved; `flat` also updates appearances with Helvetica and flattens.
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const out = process.argv[2];
(async () => {
  const fixed = new Date(Date.UTC(2026, 0, 1));
  const doc = await PDFDocument.create();
  doc.setCreationDate(fixed);
  doc.setModificationDate(fixed);
  const page = doc.addPage([400, 300]);
  const form = doc.getForm();
  form.createTextField('name').addToPage(page, { x: 50, y: 250, width: 200, height: 24 });
  form.createCheckBox('agree').addToPage(page, { x: 50, y: 210, width: 18, height: 18 });
  const radio = form.createRadioGroup('size');
  radio.addOptionToPage('S', page, { x: 50, y: 170, width: 16, height: 16 });
  radio.addOptionToPage('L', page, { x: 90, y: 170, width: 16, height: 16 });
  const region = form.createDropdown('region');
  region.addOptions(['North', 'South']);
  region.addToPage(page, { x: 50, y: 120, width: 120, height: 24 });
  const colors = form.createOptionList('colors');
  colors.addOptions(['red', 'green', 'blue']);
  colors.addToPage(page, { x: 50, y: 40, width: 120, height: 60 });

  form.getTextField('name').setText('Ada Lovelace');
  form.getCheckBox('agree').check();
  form.getRadioGroup('size').select('L');
  form.getDropdown('region').select('South');
  form.getOptionList('colors').select('green');
  console.log(
    form
      .getFields()
      .map((f) => `${f.constructor.name}:${f.getName()}`)
      .join(' '),
    form.getTextField('name').getText(),
    form.getCheckBox('agree').isChecked(),
    form.getRadioGroup('size').getSelected(),
    form.getDropdown('region').getSelected().join(),
    form.getOptionList('colors').getSelected().join(),
  );
  if (path.basename(out) === 'flat.pdf') {
    form.updateFieldAppearances(await doc.embedFont(StandardFonts.Helvetica));
    form.flatten();
    console.log('flattened', form.getFields().length);
  }
  fs.writeFileSync(out, await doc.save());
})();
