// node dayjs.cjs <out>: README way — `dayjs(date).add().format()`, plugins (utc, timezone,
// relativeTime, localizedFormat, advancedFormat, isoWeek, customParseFormat), locales de/fr; an
// invoice timeline with a fixed "now".
// probe-pkg: dayjs
// probe-ext: txt
const fs = require('node:fs');
const dayjs = require('dayjs');
for (const p of [
  'utc',
  'timezone',
  'relativeTime',
  'localizedFormat',
  'advancedFormat',
  'isoWeek',
  'customParseFormat',
])
  dayjs.extend(require(`dayjs/plugin/${p}`));
require('dayjs/locale/de');
require('dayjs/locale/fr');
const out = process.argv[2];
const now = dayjs('2026-07-01T12:00:00Z');
const lines = [];
for (let i = 0; i < 6; i++) {
  const due = now.add(i * 30, 'day');
  lines.push(
    [
      due.utc().format('YYYY-MM-DD dddd'),
      due.locale('de').utc().format('LL'),
      due.locale('fr').utc().format('dddd D MMMM'),
      due.utc().format('Do [week] W, Q'),
      due.from(now),
      due.tz('America/New_York').format('YYYY-MM-DD HH:mm z'),
      due.tz('Asia/Tokyo').format('HH:mm Z'),
    ].join(' | '),
  );
}
lines.push(
  dayjs('01.07.2026', 'DD.MM.YYYY').format('YYYY-MM-DD'),
  dayjs.utc('2026-03-29T00:30:00').tz('Europe/Berlin').format('YYYY-MM-DD HH:mm Z'),
);
lines.push(
  String(dayjs('2026-12-31').diff('2026-01-15', 'day')),
  dayjs('2026-02-30').isValid() ? 'valid' : 'invalid',
);
fs.writeFileSync(out, `${lines.join('\n')}\n`);
console.log('wrote', out, lines.length);
