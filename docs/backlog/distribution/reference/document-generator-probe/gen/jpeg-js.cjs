// node jpeg-js.cjs <out>: README way — `jpeg.decode(bytes, { useTArray: true })`, pixels edited
// (sepia, a frame), `jpeg.encode({ data, width, height }, 85)`.
// probe-pkg: jpeg-js
// probe-ext: jpg
const fs = require('node:fs');
const jpeg = require('jpeg-js');
const out = process.argv[2];
const img = jpeg.decode(fs.readFileSync('fixtures/photo.jpg'), { useTArray: true });
const { width, height, data } = img;
for (let i = 0; i < data.length; i += 4) {
  const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
  data[i] = Math.min(255, 0.393 * r + 0.769 * g + 0.189 * b);
  data[i + 1] = Math.min(255, 0.349 * r + 0.686 * g + 0.168 * b);
  data[i + 2] = Math.min(255, 0.272 * r + 0.534 * g + 0.131 * b);
}
for (let x = 0; x < width; x++)
  for (const y of [0, height - 1]) data.set([0, 0, 0, 255], (y * width + x) * 4);
const enc = jpeg.encode({ data, width, height }, 85);
fs.writeFileSync(out, enc.data);
console.log('wrote', out, width, height, data.constructor.name, enc.data.length > 0);
