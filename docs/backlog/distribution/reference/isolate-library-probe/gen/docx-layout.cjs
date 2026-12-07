// node docx-layout.cjs <out>: tables (merges, widths, shading), headers/footers with page numbers,
// numbering (bullets and a custom numbered list), a TOC, hyperlinks (external, bookmark),
// footnotes, a page break, a second section in landscape, styles.
const fs = require('node:fs');
const d = require('docx');
const out = process.argv[2];
const cell = (t, o = {}) => new d.TableCell({ children: [new d.Paragraph(t)], ...o });
const doc = new d.Document({
  features: { updateFields: true },
  styles: {
    paragraphStyles: [
      { id: 'Note', name: 'Note', basedOn: 'Normal', run: { italics: true, color: '666666' } },
    ],
  },
  numbering: {
    config: [
      {
        reference: 'steps',
        levels: [
          {
            level: 0,
            format: d.LevelFormat.DECIMAL,
            text: '%1.',
            alignment: d.AlignmentType.START,
          },
        ],
      },
    ],
  },
  footnotes: { 1: { children: [new d.Paragraph('A footnote.')] } },
  sections: [
    {
      headers: { default: new d.Header({ children: [new d.Paragraph('Header text')] }) },
      footers: {
        default: new d.Footer({
          children: [
            new d.Paragraph({
              children: [
                new d.TextRun({
                  children: ['Page ', d.PageNumber.CURRENT, ' of ', d.PageNumber.TOTAL_PAGES],
                }),
              ],
            }),
          ],
        }),
      },
      children: [
        new d.TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3' }),
        new d.Paragraph({
          text: 'Intro',
          heading: d.HeadingLevel.HEADING_1,
          children: [new d.Bookmark({ id: 'intro', children: [new d.TextRun('')] })],
        }),
        new d.Paragraph({ children: [new d.TextRun('See note'), new d.FootnoteReferenceRun(1)] }),
        new d.Paragraph({ text: 'First bullet', bullet: { level: 0 } }),
        new d.Paragraph({ text: 'Nested bullet', bullet: { level: 1 } }),
        new d.Paragraph({ text: 'Step one', numbering: { reference: 'steps', level: 0 } }),
        new d.Paragraph({ text: 'Step two', numbering: { reference: 'steps', level: 0 } }),
        new d.Paragraph({
          children: [
            new d.ExternalHyperlink({
              link: 'https://example.com',
              children: [new d.TextRun({ text: 'external', style: 'Hyperlink' })],
            }),
          ],
        }),
        new d.Paragraph({
          children: [
            new d.InternalHyperlink({
              anchor: 'intro',
              children: [new d.TextRun('back to intro')],
            }),
          ],
        }),
        new d.Paragraph({ text: 'Styled note', style: 'Note' }),
        new d.Table({
          width: { size: 100, type: d.WidthType.PERCENTAGE },
          columnWidths: [3000, 3000, 3000],
          rows: [
            new d.TableRow({
              tableHeader: true,
              children: [
                cell('Region', { shading: { fill: 'DDDDDD', type: d.ShadingType.CLEAR } }),
                cell('2025-2026', { columnSpan: 2 }),
              ],
            }),
            new d.TableRow({
              children: [
                cell('North', { rowSpan: 2, verticalAlign: d.VerticalAlign.CENTER }),
                cell('120'),
                cell('130'),
              ],
            }),
            new d.TableRow({ children: [cell('121'), cell('131')] }),
          ],
        }),
        new d.Paragraph({ children: [new d.PageBreak()] }),
        new d.Paragraph({ text: 'Details', heading: d.HeadingLevel.HEADING_2 }),
      ],
    },
    {
      properties: { page: { size: { orientation: d.PageOrientation.LANDSCAPE } } },
      children: [new d.Paragraph({ text: 'Landscape', heading: d.HeadingLevel.HEADING_1 })],
    },
  ],
});
d.Packer.toBuffer(doc).then((b) => {
  fs.writeFileSync(out, b);
  console.log('wrote', out);
});
