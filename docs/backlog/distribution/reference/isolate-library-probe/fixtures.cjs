// node fixtures.cjs <dir> <node_modules>: the routes' input files, made in real Node at probe time
// (nothing committed). Origins:
// - img.png, alpha.png, img.jpg, small.jpg: pixels computed here, encoded by the PNG/JPEG writers below.
// - Roboto-Regular.ttf: a copy of pdfmake@0.3.16 `fonts/Roboto/Roboto-Regular.ttf` from the
//   installed tree (Roboto 3.016, The Roboto Project Authors; its name table: SIL OFL 1.1).
// - form.pdf, text.pdf (pdf-lib), sample.docx, template.docx (docx), sample.xlsx (exceljs): made by
//   the probe's own libraries in real Node, from the content below.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const [dir, nm] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const lib = (name) => require(path.join(nm, name));
const put = (name, data) => fs.writeFileSync(path.join(dir, name), data);

// PNG: color type 2 (RGB) or 6 (RGBA), filter 0 per row.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const png = (w, h, channels, px) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  const raw = Buffer.alloc(h * (1 + w * channels));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = px(x, y);
      for (let c = 0; c < channels; c++) raw[y * (1 + w * channels) + 1 + x * channels + c] = v[c];
    }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
put(
  'img.png',
  png(64, 48, 3, (x, y) => [x * 4, y * 5, 128]),
);
put(
  'alpha.png',
  png(32, 32, 4, (x, y) => [255, 0, 0, (x - 16) ** 2 + (y - 16) ** 2 < 196 ? 255 : 0]),
);

// Baseline JPEG, 16×16 grayscale, one flat gray per 8×8 block (DC only), quantizer 1, the
// Annex K luminance DC table, an AC table holding EOB alone.
const jpeg = (levels, comment) => {
  const bytes = [];
  let acc = 0;
  let n = 0;
  const bits = (v, len) => {
    for (let i = len - 1; i >= 0; i--) {
      acc = (acc << 1) | ((v >> i) & 1);
      if (++n === 8) {
        bytes.push(acc);
        if (acc === 0xff) bytes.push(0);
        acc = 0;
        n = 0;
      }
    }
  };
  const dcCounts = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
  const dcCodes = [];
  for (let len = 1, code = 0, sym = 0; len <= 16; len++, code <<= 1)
    for (let i = 0; i < dcCounts[len - 1]; i++) dcCodes[sym++] = [code++, len];
  let prev = 0;
  for (const level of levels) {
    const dc = 8 * (level - 128);
    const diff = dc - prev;
    prev = dc;
    const cat = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
    bits(...dcCodes[cat]);
    if (cat) bits(diff > 0 ? diff : diff + (1 << cat) - 1, cat);
    bits(0, 1); // EOB
  }
  if (n) bits((1 << (8 - n)) - 1, 8 - n);
  const seg = (m, body) =>
    Buffer.from([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(comment ? [seg(0xfe, [...Buffer.from(comment, 'latin1')])] : []),
    seg(0xdb, [0, ...new Array(64).fill(1)]),
    seg(0xc0, [8, 0, 16, 0, 16, 1, 1, 0x11, 0]),
    seg(0xc4, [0x00, ...dcCounts, ...Array.from({ length: 12 }, (_, i) => i)]),
    seg(0xc4, [0x10, 1, ...new Array(15).fill(0), 0x00]),
    seg(0xda, [1, 1, 0x00, 0, 63, 0]),
    Buffer.from(bytes),
    Buffer.from([0xff, 0xd9]),
  ]);
};
// img.jpg carries a 5 000-byte comment: past 4 KiB `fs.readFileSync` hands a buffer of its own
// (offset 0), as for a real photo; small.jpg (under 4 KiB) comes from Node's Buffer pool.
put('img.jpg', jpeg([40, 100, 160, 220], 'probe fixture '.repeat(358).slice(0, 5000)));
put('small.jpg', jpeg([40, 100, 160, 220]));

fs.copyFileSync(
  path.join(nm, 'pdfmake/fonts/Roboto/Roboto-Regular.ttf'),
  path.join(dir, 'Roboto-Regular.ttf'),
);

(async () => {
  const { PDFDocument, StandardFonts } = lib('pdf-lib');
  const fixed = new Date(Date.UTC(2026, 0, 1));
  const form = await PDFDocument.create();
  form.setCreationDate(fixed);
  form.setModificationDate(fixed);
  const page = form.addPage([400, 300]);
  const f = form.getForm();
  f.createTextField('name').addToPage(page, { x: 50, y: 220, width: 200, height: 24 });
  f.createCheckBox('agree').addToPage(page, { x: 50, y: 180, width: 18, height: 18 });
  const dd = f.createDropdown('region');
  dd.addOptions(['North', 'South']);
  dd.addToPage(page, { x: 50, y: 140, width: 120, height: 24 });
  put('form.pdf', await form.save());
  const text = await PDFDocument.create();
  text.setCreationDate(fixed);
  text.setModificationDate(fixed);
  const font = await text.embedFont(StandardFonts.Helvetica);
  text.addPage([400, 300]).drawText('Quarterly report', { x: 40, y: 250, size: 20, font });
  text.addPage([400, 300]).drawText('Revenue grew 12% in North', { x: 40, y: 250, size: 12, font });
  put('text.pdf', await text.save());

  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell } =
    lib('docx');
  const cell = (t) => new TableCell({ children: [new Paragraph(t)] });
  put(
    'sample.docx',
    await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph({ text: 'Quarterly report', heading: HeadingLevel.HEADING_1 }),
              new Paragraph({
                children: [new TextRun('Revenue grew '), new TextRun({ text: '12%', bold: true })],
              }),
              new Table({ rows: [new TableRow({ children: [cell('North'), cell('120')] })] }),
            ],
          },
        ],
      }),
    ),
  );
  put(
    'template.docx',
    await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              new Paragraph('Dear {name},'),
              new Paragraph('{#rows}'),
              new Paragraph('{region}: {revenue}'),
              new Paragraph('{/rows}'),
            ],
          },
        ],
      }),
    ),
  );
  const ExcelJS = lib('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Revenue');
  ws.addRow(['Region', 'Revenue', 'Date']);
  ws.addRow(['North', 120, new Date(Date.UTC(2026, 10, 24))]);
  ws.addRow(['South', 95.5, new Date(Date.UTC(2026, 10, 25))]);
  ws.getCell('B4').value = { formula: 'SUM(B2:B3)', result: 215.5 };
  ws.mergeCells('A6:C6');
  ws.getCell('A6').value = 'merged';
  wb.addWorksheet('Second').addRow(['x', 1]);
  put('sample.xlsx', await wb.xlsx.writeBuffer());
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
