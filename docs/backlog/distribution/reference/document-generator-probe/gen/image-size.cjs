// node image-size.cjs <out>: `imageSize(buffer)` and `imageSizeFromFile(path)` of PNG, JPEG, SVG,
// GIF; a layout manifest (each image fitted into a 200×120 box) written as JSON.
// probe-pkg: image-size
// probe-ext: json
const fs = require('node:fs');
const { imageSize } = require('image-size');
const { imageSizeFromFile } = require('image-size/fromFile');
const out = process.argv[2];
fs.writeFileSync(
  'fixtures-chart.svg',
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"></svg>',
);
const gif = Buffer.from('R0lGODlhAwACAIAAAP///wAAACH5BAAAAAAALAAAAAADAAIAAAICjF8AOw==', 'base64');
const fit = ({ width, height }) => {
  const k = Math.min(200 / width, 120 / height);
  return { width: Math.round(width * k), height: Math.round(height * k) };
};
(async () => {
  const items = [];
  for (const f of [
    'fixtures/img.png',
    'fixtures/logo.png',
    'fixtures/photo.jpg',
    'fixtures-chart.svg',
  ]) {
    const d = imageSize(fs.readFileSync(f));
    const e = await imageSizeFromFile(f);
    items.push({
      file: f,
      ...d,
      fromFile: e.width === d.width && e.height === d.height,
      box: fit(d),
    });
  }
  items.push({ file: 'gif', ...imageSize(gif) });
  try {
    imageSize(Buffer.from('not an image'));
  } catch (e) {
    items.push({ error: e.message });
  }
  fs.writeFileSync(out, `${JSON.stringify(items, null, 2)}\n`);
  console.log('wrote', out, items.length);
})();
