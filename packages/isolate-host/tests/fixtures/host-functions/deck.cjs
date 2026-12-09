// node deck.cjs <out> (goal scenario step 2): two quarters asked concurrently, then the image one
// answer named; the numbers in a chart, the image as `data:` bytes, the deck written to <out>.
const host = require('rifty:host');
const PptxGenJS = require('pptxgenjs');

async function main(out) {
  const [q1, q2] = await Promise.all([
    host.quarterSales({ quarter: 'Q1' }),
    host.quarterSales({ quarter: 'Q2' }),
  ]);
  const png = await host.downloadImage(q2.logo);
  const pptx = new PptxGenJS();
  pptx.title = 'Sales';
  const slide = pptx.addSlide();
  slide.addChart(
    pptx.ChartType.bar,
    [q1, q2].map((q) => ({ name: q.quarter, labels: q.regions, values: q.values })),
    { x: 0.5, y: 0.5, w: 6, h: 4 },
  );
  slide.addImage({
    data: `image/png;base64,${Buffer.from(png).toString('base64')}`,
    x: 7,
    y: 0.5,
    w: 1,
    h: 1,
  });
  await pptx.writeFile({ fileName: out });
  console.log('wrote', out);
}
module.exports = main(process.argv[2]);
