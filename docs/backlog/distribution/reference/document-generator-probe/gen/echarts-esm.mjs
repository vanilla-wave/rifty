// node echarts-esm.mjs <out>: echarts SSR as an ES module — bar chart, `renderToSVGString()`.
// probe-pkg: echarts
// probe-ext: svg
import { writeFileSync } from 'node:fs';
import * as echarts from 'echarts';
const out = process.argv[2];
const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 600, height: 300 });
chart.setOption({
  animation: false,
  xAxis: { type: 'category', data: ['North', 'South', 'East'] },
  yAxis: { type: 'value' },
  series: [{ type: 'bar', data: [251.5, 196.75, 166] }],
});
const svg = chart.renderToSVGString();
chart.dispose();
writeFileSync(out, svg);
console.log('wrote', out, (svg.match(/<path/g) || []).length);
