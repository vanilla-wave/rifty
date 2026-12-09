// node fast-csv.cjs <out>: README way — `csv.parseFile(path, { headers: true })` with a transform
// and validation, rows grouped, `csv.writeToPath(out, rows, { headers, quoteColumns })`;
// `csv.writeToString` and `csv.format()` piped to a stream.
// probe-pkg: fast-csv
// probe-ext: csv
const fs = require('node:fs');
const csv = require('fast-csv');
const out = process.argv[2];
const rows = [];
let invalid = 0;
csv
  .parseFile('fixtures/data.csv', { headers: true, trim: true })
  .transform((r) => ({ ...r, revenue: Number(r.revenue), cost: Number(r.cost) }))
  .validate((r) => r.revenue > 80)
  .on('data-invalid', () => invalid++)
  .on('data', (r) => rows.push(r))
  .on('error', (e) => {
    throw e;
  })
  .on('end', async (count) => {
    const out2 = rows.map((r) => ({ ...r, margin: ((r.revenue - r.cost) / r.revenue).toFixed(3) }));
    csv
      .writeToPath(out, out2, {
        headers: true,
        quoteColumns: { owner: true },
        delimiter: ';',
        writeBOM: true,
      })
      .on('finish', async () => {
        const s = await csv.writeToString(
          [
            ['a', 'b,c'],
            ['"q"', 'Ü'],
          ],
          { headers: false },
        );
        const stream = csv.format({ headers: ['region', 'total'] });
        const ws = fs.createWriteStream(out.replace(/\.csv$/, '-totals.csv'));
        stream.pipe(ws);
        for (const r of ['North', 'South', 'East'])
          stream.write([r, rows.filter((x) => x.region === r).reduce((a, x) => a + x.revenue, 0)]);
        stream.end();
        ws.on('finish', () =>
          console.log('wrote', out, count, rows.length, invalid, JSON.stringify(s)),
        );
      });
  });
