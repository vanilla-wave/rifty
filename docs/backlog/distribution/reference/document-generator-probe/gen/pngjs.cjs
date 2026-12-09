// node pngjs.cjs <out>: README way — `fs.createReadStream(png).pipe(new PNG(...))`, pixels edited on
// 'parsed', `this.pack().pipe(fs.createWriteStream(out))`; then a bar chart drawn into a new PNG and
// written with `PNG.sync.write`, read back with `PNG.sync.read`.
// probe-pkg: pngjs
// probe-ext: png
const fs = require('node:fs');
const { PNG } = require('pngjs');
const out = process.argv[2];
fs.createReadStream('fixtures/img.png')
  .pipe(new PNG({ filterType: 4 }))
  .on('parsed', function () {
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++) {
        const i = (this.width * y + x) << 2;
        this.data[i] = 255 - this.data[i];
        this.data[i + 3] = x < 8 ? 128 : 255;
      }
    this.pack()
      .pipe(fs.createWriteStream(out))
      .on('finish', () => {
        const chart = new PNG({ width: 120, height: 80, colorType: 6 });
        const bars = [120.5, 131, 95, 101.75, 78, 88];
        bars.forEach((v, b) => {
          for (let y = 80 - Math.round(v / 2); y < 80; y++)
            for (let x = b * 20 + 2; x < b * 20 + 18; x++) {
              const i = (120 * y + x) << 2;
              chart.data.set([40 * b, 120, 255 - 40 * b, 255], i);
            }
        });
        const bytes = PNG.sync.write(chart, { colorType: 6 });
        fs.writeFileSync(out.replace(/\.png$/, '-chart.png'), bytes);
        const back = PNG.sync.read(fs.readFileSync(out));
        console.log('wrote', out, back.width, back.height, back.data.length, bytes.length);
      });
  });
