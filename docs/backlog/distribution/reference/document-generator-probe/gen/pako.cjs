// node pako.cjs <out>: README way — `pako.gzip` of a report (with a header name), `deflate`/`inflate`
// round trip, `Deflate` chunked with `push`, `ungzip` back to text.
// probe-pkg: pako
// probe-ext: gz
const fs = require('node:fs');
const pako = require('pako');
const out = process.argv[2];
const text = fs.readFileSync('fixtures/data.csv', 'utf8').repeat(50);
const gz = pako.gzip(text, { level: 9, header: { name: 'data.csv', comment: 'probe' } });
const back = pako.ungzip(gz, { to: 'string' });
const z = pako.deflate(new TextEncoder().encode(text));
const d = new pako.Deflate({ level: 6, raw: true });
const bytes = new TextEncoder().encode(text);
d.push(bytes.subarray(0, 1000), false);
d.push(bytes.subarray(1000), true);
const raw = pako.inflateRaw(d.result);
fs.writeFileSync(out, gz);
fs.writeFileSync(out.replace(/\.gz$/, '.zz'), z);
console.log('wrote', out, gz.length, back === text, raw.length === bytes.length, d.err);
