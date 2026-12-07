// node docx-packer.cjs <out>: every `Packer.*` (toBuffer, toBase64String, toString, toArrayBuffer,
// toBlob, toStream, pack) and toBuffer prettified; each written beside <out>, its type printed.
const fs = require('node:fs');
const path = require('node:path');
const { Document, Packer, Paragraph } = require('docx');
const out = process.argv[2];
const dir = path.dirname(out);
const doc = () => new Document({ sections: [{ children: [new Paragraph('Packer outputs')] }] });
const save = (name, buf) => fs.writeFileSync(path.join(dir, name), buf);
const kind = (v) => (typeof v === 'string' ? 'string' : v?.constructor?.name);
const step = async (name, fn) => {
  try {
    console.log(`${name}: ${await fn()}`);
  } catch (e) {
    console.log(`${name}: ${e?.name}: ${e?.message}`);
  }
};
(async () => {
  await step('toBuffer', async () => {
    const v = await Packer.toBuffer(doc());
    save('toBuffer.docx', v);
    return kind(v);
  });
  await step('toBuffer pretty', async () => {
    const v = await Packer.toBuffer(doc(), true);
    save('toBuffer-pretty.docx', v);
    return kind(v);
  });
  await step('toBase64String', async () => {
    const v = await Packer.toBase64String(doc());
    save('toBase64String.docx', Buffer.from(v, 'base64'));
    return kind(v);
  });
  await step('toString', async () => {
    const v = await Packer.toString(doc());
    save('toString.docx', Buffer.from(v, 'latin1'));
    return kind(v);
  });
  await step('toArrayBuffer', async () => {
    const v = await Packer.toArrayBuffer(doc());
    save('toArrayBuffer.docx', Buffer.from(v));
    return kind(v);
  });
  await step('toBlob', async () => {
    const v = await Packer.toBlob(doc());
    save('toBlob.docx', Buffer.from(await v.arrayBuffer()));
    return `${kind(v)} ${v.type}`;
  });
  await step('pack uint8array', async () => {
    const v = await Packer.pack(doc(), 'uint8array');
    save('pack-uint8array.docx', v);
    return kind(v);
  });
  await step(
    'toStream',
    () =>
      new Promise((resolve, reject) => {
        const s = Packer.toStream(doc());
        const ws = fs.createWriteStream(out);
        s.on('error', reject);
        ws.on('finish', () => resolve(kind(s))).on('error', reject);
        s.pipe(ws);
      }),
  );
})();
