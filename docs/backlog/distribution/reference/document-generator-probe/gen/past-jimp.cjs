// node past-jimp.cjs <out>: diagnostic, not a route of the table — `jimp.cjs`'s core with
// `require('buffer').constants` (its first guest stop: `undefined`) set by the program to Node
// v24's values.
// probe-pkg: jimp
// probe-ext: png
const buffer = require('node:buffer');
if (!buffer.constants)
  buffer.constants = { MAX_LENGTH: 2 ** 53 - 1, MAX_STRING_LENGTH: 2 ** 29 - 24 };
const { Jimp } = require('jimp');
const out = process.argv[2];
(async () => {
  const photo = await Jimp.read('fixtures/photo.jpg');
  const logo = await Jimp.read('fixtures/logo.png');
  photo.resize({ w: 160 }).composite(logo, 4, 4);
  await photo.write(out);
  console.log('wrote', out, photo.width, photo.height);
})();
