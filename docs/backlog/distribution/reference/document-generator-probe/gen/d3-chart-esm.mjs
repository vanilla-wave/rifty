// node d3-chart-esm.mjs <out>: d3-scale + d3-shape as ES modules — a line and a pie as SVG.
// probe-pkg: d3-shape d3-scale
// probe-ext: svg
import { writeFileSync } from 'node:fs';
import { scaleLinear, scalePoint } from 'd3-scale';
import { arc, curveCatmullRom, line, pie } from 'd3-shape';
const out = process.argv[2];
const data = [120.5, 131, 95, 101.75, 78, 88];
const x = scalePoint()
  .domain(data.map((_, i) => `p${i}`))
  .range([20, 300]);
const y = scaleLinear().domain([0, 140]).range([180, 10]);
const l = line()
  .x((_, i) => x(`p${i}`))
  .y((d) => y(d))
  .curve(curveCatmullRom)(data);
const arcs = pie()(data).map((s) => arc().innerRadius(0).outerRadius(50)(s));
writeFileSync(
  out,
  `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="200"><path d="${l}" fill="none" stroke="black"/>${arcs.map((d) => `<path transform="translate(360,100)" d="${d}"/>`).join('')}</svg>\n`,
);
console.log('wrote', out, arcs.length, y.ticks(4).join(','));
