// node jimp.cjs <out>: README way — `Jimp.read(file)`, resize, crop, greyscale, composite a PNG
// logo, print text with a bundled bitmap font (`loadFont(SANS_16_BLACK)`), `write(out)` PNG; a JPEG
// thumbnail by `getBuffer('image/jpeg', { quality })`.
// probe-pkg: jimp
// probe-ext: png
const fs = require('node:fs');
const { Jimp, loadFont, HorizontalAlign } = require('jimp');
const { SANS_16_BLACK } = require('jimp/fonts');
const out = process.argv[2];
(async () => {
  const photo = await Jimp.read('fixtures/photo.jpg');
  const logo = await Jimp.read('fixtures/logo.png');
  const canvas = new Jimp({ width: 320, height: 200, color: 0xffffffff });
  photo.resize({ w: 192 });
  canvas.composite(photo, 8, 8);
  canvas.composite(logo.clone().resize({ w: 48, h: 48 }), 260, 8);
  const font = await loadFont(SANS_16_BLACK);
  canvas.print({
    font,
    x: 8,
    y: 150,
    text: { text: 'Quarterly report', alignmentX: HorizontalAlign.LEFT },
    maxWidth: 300,
  });
  const grey = photo.clone().greyscale().crop({ x: 0, y: 0, w: 64, h: 64 });
  canvas.composite(grey, 220, 80);
  await canvas.write(out);
  const thumb = await canvas.clone().resize({ w: 160 }).getBuffer('image/jpeg', { quality: 80 });
  fs.writeFileSync(out.replace(/\.png$/, '-thumb.jpg'), thumb);
  console.log('wrote', out, canvas.width, canvas.height, photo.height, thumb.length > 0);
})();
