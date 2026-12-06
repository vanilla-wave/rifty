const buffer = require('node:buffer');
console.log('kMaxLength', buffer.kMaxLength);
buffer.kMaxLength = 64;
const zlib = require('node:zlib');
const gz = zlib.gzipSync(Buffer.alloc(256, 'a'));
try {
  console.log('gunzipSync', zlib.gunzipSync(gz).length);
} catch (e) {
  console.log('gunzipSync threw', e.name, e.code, e.message);
}
zlib.gunzip(gz, (e, out) =>
  console.log('gunzip', e ? `${e.name} ${e.code} ${e.message}` : out.length),
);
