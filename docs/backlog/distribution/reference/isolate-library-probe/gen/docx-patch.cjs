// node docx-patch.cjs <out>: `patchDocument` over an existing docx (made here with docx, then read
// back from disk): text, paragraphs, an image and a table into `{{…}}` placeholders.
const fs = require('node:fs');
const path = require('node:path');
const d = require('docx');
const out = process.argv[2];
const tpl = path.join(path.dirname(out), 'template.docx');
(async () => {
  const template = new d.Document({
    sections: [
      {
        children: [
          new d.Paragraph('Dear {{name}},'),
          new d.Paragraph('{{body}}'),
          new d.Paragraph('{{logo}}'),
          new d.Paragraph('{{table}}'),
        ],
      },
    ],
  });
  fs.writeFileSync(tpl, await d.Packer.toBuffer(template));
  const patched = await d.patchDocument({
    outputType: 'nodebuffer',
    data: fs.readFileSync(tpl),
    keepOriginalStyles: true,
    patches: {
      name: { type: d.PatchType.PARAGRAPH, children: [new d.TextRun({ text: 'Ada', bold: true })] },
      body: {
        type: d.PatchType.DOCUMENT,
        children: [
          new d.Paragraph('First line.'),
          new d.Paragraph({ text: 'Heading', heading: d.HeadingLevel.HEADING_2 }),
        ],
      },
      logo: {
        type: d.PatchType.PARAGRAPH,
        children: [
          new d.ImageRun({
            type: 'png',
            data: fs.readFileSync('fixtures/img.png'),
            transformation: { width: 32, height: 24 },
          }),
        ],
      },
      table: {
        type: d.PatchType.DOCUMENT,
        children: [
          new d.Table({
            rows: [
              new d.TableRow({
                children: [new d.TableCell({ children: [new d.Paragraph('cell')] })],
              }),
            ],
          }),
        ],
      },
    },
  });
  fs.writeFileSync(out, patched);
  console.log('patched', patched.constructor.name);
})();
