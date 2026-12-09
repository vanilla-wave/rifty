// node qrcode.cjs <out>: README way — `QRCode.toFile(out, text, opts)` (PNG), `toString(text,
// { type: 'svg' })`, `toDataURL`, `toBuffer`, `QRCode.create` (segments, version).
// probe-pkg: qrcode
// probe-ext: png
const fs = require('node:fs');
const QRCode = require('qrcode');
const out = process.argv[2];
const text = 'https://example.com/reports/2026-Q2?id=42&region=North';
(async () => {
  await QRCode.toFile(out, text, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 256,
    color: { dark: '#1f2937', light: '#ffffff' },
  });
  const svg = await QRCode.toString(text, { type: 'svg', errorCorrectionLevel: 'M' });
  fs.writeFileSync(out.replace(/\.png$/, '.svg'), svg);
  const url = await QRCode.toDataURL([
    { data: 'REPORT', mode: 'alphanumeric' },
    { data: '2026', mode: 'numeric' },
  ]);
  const buf = await QRCode.toBuffer('Ünïcödé ✓ 漢字', { type: 'png' });
  fs.writeFileSync(out.replace(/\.png$/, '-utf8.png'), buf);
  const qr = QRCode.create(text, { errorCorrectionLevel: 'L' });
  const term = await QRCode.toString('hi', { type: 'utf8' });
  console.log(
    'wrote',
    out,
    qr.version,
    qr.modules.size,
    url.slice(0, 40),
    url.length,
    term.split('\n').length,
  );
})();
