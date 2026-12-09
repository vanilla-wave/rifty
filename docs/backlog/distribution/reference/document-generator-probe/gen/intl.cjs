// node intl.cjs <out>: no package — what a generator formats with `Intl` itself: currency and units
// (`NumberFormat` de-DE/en-IN/ja-JP, compact, percent), `DateTimeFormat` with time zones, `PluralRules`,
// `Collator` sort (de, sv), `ListFormat`, `RelativeTimeFormat`, `Segmenter`, `toLocaleString`.
// probe-pkg:
// probe-ext: txt
const fs = require('node:fs');
const out = process.argv[2];
const lines = [];
const n = 1234567.891;
for (const [loc, cur] of [
  ['de-DE', 'EUR'],
  ['en-IN', 'INR'],
  ['ja-JP', 'JPY'],
  ['ru-RU', 'RUB'],
  ['ar-EG', 'EGP'],
])
  lines.push(
    `${loc} ${new Intl.NumberFormat(loc, { style: 'currency', currency: cur }).format(n)} ${new Intl.NumberFormat(loc, { notation: 'compact' }).format(n)} ${new Intl.NumberFormat(loc, { style: 'percent', maximumFractionDigits: 1 }).format(0.1234)} ${new Intl.NumberFormat(loc, { style: 'unit', unit: 'kilometer-per-hour' }).format(88)}`,
  );
const d = new Date(Date.UTC(2026, 6, 1, 12, 30));
for (const tz of ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney'])
  lines.push(
    `${tz} ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'long', timeZone: tz }).format(d)}`,
  );
lines.push(
  new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long', year: 'numeric' })
    .formatToParts(d)
    .map((p) => `${p.type}:${p.value}`)
    .join(','),
);
lines.push(
  ['ru', 'ar', 'en']
    .map((l) => [0, 1, 2, 5, 21].map((k) => new Intl.PluralRules(l).select(k)).join('/'))
    .join(' '),
);
lines.push(
  ['Äpfel', 'Zebra', 'apfel', 'Öl', 'Ösel', 'Ångström']
    .sort(new Intl.Collator('de').compare)
    .join(','),
  ['Äpfel', 'Zebra', 'Öl', 'Ångström'].sort(new Intl.Collator('sv').compare).join(','),
);
lines.push(
  new Intl.ListFormat('de', { type: 'conjunction' }).format(['North', 'South', 'East']),
  new Intl.RelativeTimeFormat('fr', { numeric: 'auto' }).format(-1, 'day'),
);
lines.push(
  [...new Intl.Segmenter('en', { granularity: 'word' }).segment('Revenue grew 12%.')]
    .filter((s) => s.isWordLike)
    .length.toString(),
);
lines.push(
  (448.25).toLocaleString('de-CH', { style: 'currency', currency: 'CHF' }),
  d.toLocaleDateString('ja-JP', { timeZone: 'UTC', era: 'long' }),
  new Intl.DisplayNames('de', { type: 'region' }).of('JP'),
);
lines.push(
  Intl.DateTimeFormat().resolvedOptions().locale,
  String(Intl.supportedValuesOf('currency').length > 100),
);
fs.writeFileSync(out, `${lines.join('\n')}\n`);
console.log('wrote', out, lines.length);
