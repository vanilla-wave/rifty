// node jimp-esm.mjs <out>: jimp as an ES module — read, resize, composite, `write(out)`.
// probe-pkg: jimp
// probe-ext: png
import { Jimp } from 'jimp';
const out = process.argv[2];
const photo = await Jimp.read('fixtures/photo.jpg');
const logo = await Jimp.read('fixtures/logo.png');
photo.resize({ w: 160 }).composite(logo, 4, 4);
await photo.write(out);
console.log('wrote', out, photo.width, photo.height);
