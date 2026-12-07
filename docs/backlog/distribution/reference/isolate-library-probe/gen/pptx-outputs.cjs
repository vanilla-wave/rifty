// node pptx-outputs.cjs <out>: every `write({outputType})`, `stream()`, `writeFile({compression})`;
// each result written to a file beside <out> (a Blob through arrayBuffer()), its type printed.
const fs = require('node:fs');
const path = require('node:path');
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const dir = path.dirname(out);
const deck = () => {
  const p = new PptxGenJS();
  p.addSlide().addText('Outputs', { x: 1, y: 1, w: 5, h: 1 });
  return p;
};
const toBuf = async (v) =>
  typeof v === 'string'
    ? Buffer.from(v, 'latin1')
    : v instanceof ArrayBuffer
      ? Buffer.from(v)
      : ArrayBuffer.isView(v)
        ? Buffer.from(v.buffer, v.byteOffset, v.byteLength)
        : typeof Blob !== 'undefined' && v instanceof Blob
          ? Buffer.from(await v.arrayBuffer())
          : Buffer.from(String(v));
(async () => {
  for (const t of [
    undefined,
    'nodebuffer',
    'base64',
    'binarystring',
    'uint8array',
    'arraybuffer',
    'blob',
    'STREAM',
  ]) {
    try {
      const v = await deck().write(
        t === undefined ? undefined : { outputType: t, compression: true },
      );
      const kind = typeof v === 'string' ? 'string' : v?.constructor?.name;
      const buf = t === 'base64' ? Buffer.from(v, 'base64') : await toBuf(v);
      fs.writeFileSync(path.join(dir, `write-${t ?? 'default'}.pptx`), buf);
      console.log(`write ${t}: ${kind}`);
    } catch (e) {
      console.log(`write ${t}: ${e?.name}: ${e?.message}`);
    }
  }
  try {
    const v = await deck().stream();
    fs.writeFileSync(path.join(dir, 'stream.pptx'), await toBuf(v));
    console.log(`stream: ${v?.constructor?.name}`);
  } catch (e) {
    console.log(`stream: ${e?.name}: ${e?.message}`);
  }
  console.log('writeFile', await deck().writeFile({ fileName: out, compression: true }));
})();
