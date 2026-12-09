// node echarts.cjs <out>: echarts server-side rendering as its docs show — `echarts.init(null,
// null, { renderer: 'svg', ssr: true, width, height })`, `setOption` (bar + line, two axes, legend,
// title, data labels, a pie), `renderToSVGString()`, `dispose()`.
// probe-pkg: echarts
// probe-ext: svg
const fs = require('node:fs');
const echarts = require('echarts');
const out = process.argv[2];
const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 800, height: 450 });
chart.setOption({
  animation: false,
  title: { text: 'Revenue by quarter', subtext: 'EUR, unaudited' },
  legend: { data: ['Revenue', 'Cost', 'Margin %'], top: 30 },
  grid: { left: 60, right: 260, top: 70, bottom: 40 },
  xAxis: { type: 'category', data: ['Q1', 'Q2', 'Q3', 'Q4'] },
  yAxis: [
    { type: 'value', name: 'EUR' },
    { type: 'value', name: '%', max: 100 },
  ],
  series: [
    {
      name: 'Revenue',
      type: 'bar',
      data: [293.5, 320.75, 301, 344],
      label: { show: true, position: 'top' },
    },
    { name: 'Cost', type: 'bar', data: [216.5, 217.25, 230, 240] },
    { name: 'Margin %', type: 'line', yAxisIndex: 1, smooth: true, data: [26.2, 32.3, 23.6, 30.2] },
    {
      name: 'Share',
      type: 'pie',
      center: ['85%', '55%'],
      radius: ['20%', '35%'],
      data: [
        { name: 'North', value: 251.5 },
        { name: 'South', value: 196.75 },
        { name: 'East', value: 166 },
      ],
    },
  ],
});
const svg = chart.renderToSVGString();
chart.dispose();
fs.writeFileSync(out, svg);
console.log(
  'wrote',
  out,
  svg.length > 1000,
  (svg.match(/<path/g) || []).length,
  (svg.match(/<text/g) || []).length,
);
