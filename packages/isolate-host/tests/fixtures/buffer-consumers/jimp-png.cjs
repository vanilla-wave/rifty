// node jimp-png.cjs <out>: jimp@2.3.0 encodes a PNG, `Jimp.read`s it back (its decoder reads
// `require('buffer').constants.MAX_LENGTH`), from a Buffer and from the file `<out>`.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Jimp } = require('jimp');
const out = process.argv[2];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
(async () => {
  const img = new Jimp({ width: 64, height: 40, color: 0x336699ff });
  for (let x = 0; x < 64; x++)
    img.setPixelColor((((x * 4) << 24) | ((255 - x) << 16) | 0x80ff) >>> 0, x, x % 40);
  const png = await img.getBuffer('image/png');
  console.log('png', png.length, sha(png));
  const back = await Jimp.read(png);
  console.log('read buffer', back.width, back.height, sha(back.bitmap.data));
  await back.resize({ w: 32 }).write(out);
  const file = await Jimp.read(out);
  console.log(
    'read file',
    file.width,
    file.height,
    sha(file.bitmap.data),
    sha(fs.readFileSync(out)),
  );
})().catch((e) => {
  console.log('threw', e.name, e.message);
  process.exitCode = 1;
});
