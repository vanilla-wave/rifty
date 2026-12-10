// node react-pdf-esm.mjs <out>: @react-pdf/renderer as an ES module — `renderToBuffer` of a page.
// probe-pkg: @react-pdf/renderer react
// probe-ext: pdf
import { writeFileSync } from 'node:fs';
import { Document, Page, Text, renderToBuffer } from '@react-pdf/renderer';
import React from 'react';
const out = process.argv[2];
const h = React.createElement;
const buf = await renderToBuffer(
  h(
    Document,
    { creationDate: new Date(Date.UTC(2026, 6, 1)) },
    h(Page, { size: 'A5' }, h(Text, null, 'Quarterly report')),
  ),
);
writeFileSync(out, buf);
console.log('wrote', out, buf.length > 500);
