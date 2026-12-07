// node docx-images.cjs <out>: `ImageRun` from a file's bytes (PNG, PNG with alpha, JPEG), inline
// and floating, with alt text.
const fs = require('node:fs');
const {
  Document,
  Packer,
  Paragraph,
  ImageRun,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
  TextWrappingType,
} = require('docx');
const out = process.argv[2];
const img = (type, f, extra) =>
  new ImageRun({
    type,
    data: fs.readFileSync(f),
    transformation: { width: 64, height: 48 },
    ...extra,
  });
const doc = new Document({
  sections: [
    {
      children: [
        new Paragraph({
          children: [
            img('png', 'fixtures/img.png', {
              altText: { title: 't', description: 'd', name: 'n' },
            }),
          ],
        }),
        new Paragraph({
          children: [img('png', 'fixtures/alpha.png'), img('jpg', 'fixtures/img.jpg')],
        }),
        new Paragraph({
          children: [
            img('png', 'fixtures/img.png', {
              floating: {
                horizontalPosition: {
                  relative: HorizontalPositionRelativeFrom.PAGE,
                  offset: 1014400,
                },
                verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 1014400 },
                wrap: { type: TextWrappingType.SQUARE },
              },
            }),
          ],
        }),
      ],
    },
  ],
});
Packer.toBuffer(doc).then((b) => {
  fs.writeFileSync(out, b);
  console.log('wrote', out);
});
