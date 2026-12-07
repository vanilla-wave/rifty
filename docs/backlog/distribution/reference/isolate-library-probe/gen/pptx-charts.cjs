// node pptx-charts.cjs <out>: one slide per chart type, a multi-type (combo) chart, options.
// pptxgenjs colors a series past `chartColors` with Math.random (pptxgen.cjs.js:3719, :3909,
// :4306): seeded here so two runs, Node's or the guest's, can be compared.
let seed = 1;
Math.random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const pptx = new PptxGenJS();
const labels = ['Q1', 'Q2', 'Q3', 'Q4'];
const data = [
  { name: 'North', labels, values: [10, 20, 15, 30] },
  { name: 'South', labels, values: [8, 12, 22, 18] },
];
const C = pptx.ChartType;
for (const t of [C.bar, C.bar3d, C.line, C.area, C.pie, C.doughnut, C.radar, C.scatter, C.bubble]) {
  const d =
    t === C.scatter
      ? [
          { name: 'X', values: [1, 2, 3, 4] },
          { name: 'Y', values: [5, 3, 6, 2] },
        ]
      : t === C.bubble
        ? [
            { name: 'X', values: [1, 2, 3] },
            { name: 'Y', values: [5, 3, 6], sizes: [4, 8, 2] },
          ]
        : t === C.pie || t === C.doughnut
          ? data.slice(0, 1)
          : data;
  pptx.addSlide().addChart(t, d, {
    x: 0.5,
    y: 0.5,
    w: 8,
    h: 4.5,
    showLegend: true,
    legendPos: 'b',
    showTitle: true,
    title: `chart ${t}`,
    showValue: t !== C.scatter && t !== C.bubble,
    dataLabelFormatCode: '0.0',
    chartColors: ['1F77B4', 'FF7F0E'],
  });
}
pptx.addSlide().addChart(
  [
    { type: C.bar, data: data.slice(0, 1), options: { barGrouping: 'clustered' } },
    {
      type: C.line,
      data: data.slice(1),
      options: { secondaryValAxis: true, secondaryCatAxis: true },
    },
  ],
  {
    x: 0.5,
    y: 0.5,
    w: 8,
    h: 4.5,
    valAxes: [
      { showValAxisTitle: true, valAxisTitle: 'A' },
      { showValAxisTitle: true, valAxisTitle: 'B' },
    ],
    catAxes: [{ catAxisTitle: 'Q' }, { catAxisHidden: true }],
  },
);
pptx.writeFile({ fileName: out }).then((n) => console.log('wrote', n));
