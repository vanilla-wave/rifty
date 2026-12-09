// node react-pdf.cjs <out>: README way without JSX — `React.createElement` of `Document`/`Page`/
// `View`/`Text`/`Image` with `StyleSheet.create`, a table of rows, a PNG by path, page numbers via
// `render`, `renderToFile(element, out)`; @react-pdf/renderer 4 is ES-module-only, here by `require`.
// probe-pkg: @react-pdf/renderer react
// probe-ext: pdf
const React = require('react');
const {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
  renderToFile,
} = require('@react-pdf/renderer');
const out = process.argv[2];
const h = React.createElement;
const s = StyleSheet.create({
  page: { padding: 30, fontSize: 11, fontFamily: 'Helvetica' },
  title: { fontSize: 20, marginBottom: 10, fontFamily: 'Helvetica-Bold' },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#ccc', paddingVertical: 4 },
  cell: { flex: 1 },
  num: { flex: 1, textAlign: 'right' },
  footer: { position: 'absolute', bottom: 20, right: 30, fontSize: 9 },
});
const rows = [
  ['North', 251.5],
  ['South', 196.75],
  ['East', 166],
];
const doc = h(
  Document,
  {
    title: 'Quarterly report',
    author: 'probe',
    creationDate: new Date(Date.UTC(2026, 6, 1)),
    modificationDate: new Date(Date.UTC(2026, 6, 1)),
  },
  h(
    Page,
    { size: 'A4', style: s.page },
    h(Text, { style: s.title }, 'Quarterly report'),
    h(Image, { src: 'fixtures/img.png', style: { width: 128, height: 96, marginBottom: 10 } }),
    ...rows.map(([r, v]) =>
      h(
        View,
        { key: r, style: s.row },
        h(Text, { style: s.cell }, r),
        h(Text, { style: s.num }, v.toFixed(2)),
      ),
    ),
    h(Text, { style: { marginTop: 10 } }, 'Revenue grew 12% in North. '.repeat(40)),
    h(Text, {
      style: s.footer,
      fixed: true,
      render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`,
    }),
  ),
  h(Page, { size: 'A4', orientation: 'landscape', style: s.page }, h(Text, null, 'Appendix')),
);
renderToFile(doc, out).then(() => console.log('wrote', out));
