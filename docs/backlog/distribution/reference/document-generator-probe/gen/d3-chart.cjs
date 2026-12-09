// node d3-chart.cjs <out>: a line + area + bar + pie chart as an SVG string (no DOM) — d3-scale
// (`scaleLinear`, `scaleBand`, `scaleTime`, `scaleOrdinal`, ticks, `tickFormat`) and d3-shape
// (`line`, `area`, `curveMonotoneX`, `pie`, `arc`, `stack`), both ES-module-only, by `require`.
// probe-pkg: d3-shape d3-scale
// probe-ext: svg
const fs = require('node:fs');
const { scaleLinear, scaleBand, scaleTime, scaleOrdinal } = require('d3-scale');
const { line, area, curveMonotoneX, pie, arc, stack } = require('d3-shape');
const out = process.argv[2];
const W = 640;
const H = 360;
const months = Array.from({ length: 12 }, (_, i) => ({
  date: new Date(Date.UTC(2026, i, 1)),
  north: 100 + 20 * Math.sin(i / 2),
  south: 80 + 3 * i,
}));
const x = scaleTime().domain([months[0].date, months[11].date]).range([40, 380]);
const y = scaleLinear().domain([0, 160]).nice().range([300, 20]);
const p = [];
p.push(
  `<path d="${line()
    .x((d) => x(d.date))
    .y((d) => y(d.north))
    .curve(curveMonotoneX)(months)}" fill="none" stroke="#1f77b4"/>`,
);
p.push(
  `<path d="${area()
    .x((d) => x(d.date))
    .y0(y(0))
    .y1((d) => y(d.south))(months)}" fill="#ff7f0e" opacity="0.3"/>`,
);
for (const t of y.ticks(5)) p.push(`<text x="10" y="${y(t)}">${y.tickFormat(5, '.1f')(t)}</text>`);
for (const t of x.ticks(4))
  p.push(`<text x="${x(t)}" y="320">${t.toISOString().slice(0, 7)}</text>`);
const regions = ['North', 'South', 'East'];
const band = scaleBand().domain(regions).range([420, 620]).padding(0.2);
const color = scaleOrdinal().domain(regions).range(['#1f77b4', '#ff7f0e', '#2ca02c']);
const series = stack().keys(['q1', 'q2'])([
  { r: 'North', q1: 120.5, q2: 131 },
  { r: 'South', q1: 95, q2: 101.75 },
  { r: 'East', q1: 78, q2: 88 },
]);
const yb = scaleLinear().domain([0, 260]).range([300, 20]);
for (const s of series)
  for (const [i, d] of s.entries())
    p.push(
      `<rect x="${band(regions[i])}" y="${yb(d[1])}" width="${band.bandwidth()}" height="${yb(d[0]) - yb(d[1])}" fill="${color(regions[i])}" opacity="${s.index ? 0.6 : 1}"/>`,
    );
const arcs = pie()
  .sort(null)
  .value((d) => d[1])([
  ['North', 251.5],
  ['South', 196.75],
  ['East', 166],
]);
const a = arc().innerRadius(20).outerRadius(40).padAngle(0.02).cornerRadius(2);
for (const s of arcs)
  p.push(`<path transform="translate(560,330)" d="${a(s)}" fill="${color(s.data[0])}"/>`);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n${p.join('\n')}\n</svg>\n`;
fs.writeFileSync(out, svg);
console.log('wrote', out, p.length, y.domain().join('..'), x.ticks(4).length);
