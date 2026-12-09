// node image-size-esm.mjs <out>: image-size as an ES module — `imageSize(buffer)`,
// `imageSizeFromFile`, a layout manifest as JSON.
// probe-pkg: image-size
// probe-ext: json
import { readFileSync, writeFileSync } from 'node:fs';
import { imageSize } from 'image-size';
import { imageSizeFromFile } from 'image-size/fromFile';
const out = process.argv[2];
const items = [];
for (const f of ['fixtures/img.png', 'fixtures/logo.png', 'fixtures/photo.jpg']) {
  const d = imageSize(readFileSync(f));
  const e = await imageSizeFromFile(f);
  items.push({ file: f, ...d, fromFile: e.width === d.width && e.height === d.height });
}
writeFileSync(out, `${JSON.stringify(items, null, 2)}\n`);
console.log('wrote', out, items.length);
