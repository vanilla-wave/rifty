// node date-fns.cjs <out>: a payment schedule as a document generator writes one — `addMonths`,
// `eachWeekOfInterval`, `differenceInBusinessDays`, `format` with locales (de, ru, ja),
// `formatDistance`, `parseISO`, `isWeekend`, `lastDayOfMonth`; local dates built from components.
// probe-pkg: date-fns
// probe-ext: txt
const fs = require('node:fs');
const {
  addMonths,
  eachWeekOfInterval,
  differenceInBusinessDays,
  format,
  formatDistance,
  parseISO,
  isWeekend,
  lastDayOfMonth,
  startOfQuarter,
  formatRelative,
} = require('date-fns');
const { de, ru, ja } = require('date-fns/locale');
const out = process.argv[2];
const start = new Date(2026, 0, 15, 9, 30);
const lines = [];
for (let i = 0; i < 12; i++) {
  const d = addMonths(start, i);
  lines.push(
    [
      format(d, 'yyyy-MM-dd EEE'),
      format(d, 'PPPP', { locale: de }),
      format(d, 'd MMMM yyyy', { locale: ru }),
      format(d, 'PPP', { locale: ja }),
      isWeekend(d),
      format(lastDayOfMonth(d), 'do MMM'),
    ].join(' | '),
  );
}
const weeks = eachWeekOfInterval({ start, end: addMonths(start, 1) }, { weekStartsOn: 1 }).map(
  (d) => format(d, 'MM/dd'),
);
lines.push(weeks.join(' '));
lines.push(String(differenceInBusinessDays(new Date(2026, 11, 31), start)));
lines.push(
  formatDistance(new Date(2026, 5, 1), start, { addSuffix: true }),
  formatDistance(new Date(2026, 5, 1), start, { locale: de }),
);
lines.push(
  format(parseISO('2026-07-01T12:00:00'), "yyyy-MM-dd'T'HH:mm"),
  format(startOfQuarter(start), 'QQQ yyyy'),
);
lines.push(formatRelative(new Date(2026, 0, 13), start, { locale: de }));
fs.writeFileSync(out, `${lines.join('\n')}\n`);
console.log('wrote', out, lines.length);
