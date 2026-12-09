// node jimp-png.mjs <out>: jimp@2.3.0 as an ES module — it links (imports `constants` from
// `node:buffer`), encodes a PNG and reads it back.
import { createHash } from 'node:crypto';
import { Jimp } from 'jimp';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const img = new Jimp({ width: 16, height: 16, color: 0xff0000ff });
const png = await img.getBuffer('image/png');
const back = await Jimp.read(png);
await back.write(process.argv[2]);
console.log('png', png.length, sha(png), back.width, back.height, sha(back.bitmap.data));
