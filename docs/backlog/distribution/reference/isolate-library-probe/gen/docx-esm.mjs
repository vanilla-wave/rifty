// node docx-esm.mjs <out>: docx.cjs as ESM (named imports, top-level await).
import { writeFileSync } from 'node:fs';
import {
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
const out = process.argv[2];
const cell = (t) => new TableCell({ children: [new Paragraph(t)] });
const doc = new Document({
  creator: 'probe',
  title: 'Probe document',
  sections: [
    {
      children: [
        new Paragraph({ text: 'Quarterly report', heading: HeadingLevel.HEADING_1 }),
        new Paragraph({
          children: [new TextRun('Revenue grew '), new TextRun({ text: '12%', bold: true })],
        }),
        new Table({
          rows: [
            new TableRow({ children: [cell('Region'), cell('Revenue')] }),
            new TableRow({ children: [cell('North'), cell('120')] }),
          ],
        }),
        new Paragraph({
          children: [
            new ImageRun({
              type: 'png',
              data: Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
                'base64',
              ),
              transformation: { width: 20, height: 20 },
            }),
          ],
        }),
      ],
    },
  ],
});
writeFileSync(out, await Packer.toBuffer(doc));
console.log('wrote', out);
