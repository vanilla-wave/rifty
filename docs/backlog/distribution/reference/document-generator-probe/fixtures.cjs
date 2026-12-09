// node fixtures.cjs <dir> <node_modules>: the generators' input files, made in real Node at probe
// time (nothing committed). Origins:
// - img.png, logo.png: pixels computed here, encoded by the PNG writer below.
// - photo.jpg: pixels computed here, encoded by jpeg-js (the probe's own package) in real Node.
// - key.pem: an RSA-2048 PKCS#8 key from Node's `crypto.generateKeyPairSync` (fresh each probe
//   run; Node and the guest read the same file).
// - report.md, page.html, data.csv, config.yaml, *.ejs, *.hbs: the text below.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const [dir, nm] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const put = (name, data) => fs.writeFileSync(path.join(dir, name), data);

// PNG: color type 2 (RGB) or 6 (RGBA), filter 0 per row.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const png = (w, h, channels, px) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  const raw = Buffer.alloc(h * (1 + w * channels));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = px(x, y);
      for (let c = 0; c < channels; c++) raw[y * (1 + w * channels) + 1 + x * channels + c] = v[c];
    }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
put(
  'img.png',
  png(64, 48, 3, (x, y) => [x * 4, y * 5, 128]),
);
put(
  'logo.png',
  png(32, 32, 4, (x, y) => [20, 90, 200, (x - 16) ** 2 + (y - 16) ** 2 < 196 ? 255 : 0]),
);
const jpeg = require(path.join(nm, 'jpeg-js'));
const w = 96;
const h = 64;
const data = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = (x * 255) / w;
    data[i + 1] = (y * 255) / h;
    data[i + 2] = ((x + y) * 7) & 255;
    data[i + 3] = 255;
  }
put('photo.jpg', jpeg.encode({ data, width: w, height: h }, 90).data);

put(
  'key.pem',
  crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey,
);

const rows = [
  ['region', 'quarter', 'revenue', 'cost', 'owner'],
  ['North', 'Q1', '120.50', '80', 'Ada Lovelace'],
  ['North', 'Q2', '131', '84.25', 'Ada Lovelace'],
  ['South', 'Q1', '95', '70', 'Grace "Amazing" Hopper'],
  ['South', 'Q2', '101.75', '72', 'Grace "Amazing" Hopper'],
  ['East', 'Q1', '78', '66.5', 'Émilie du Châtelet, Marquise'],
  ['East', 'Q2', '88', '61', 'Émilie du Châtelet, Marquise'],
];
put(
  'data.csv',
  `${rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n')}\n`,
);
put(
  'report.md',
  `# Quarterly report

Revenue grew **12%** in _North_; see [the data](https://example.com/data.csv "data").

## Highlights

- North: 251.50
- South: 196.75
  - two new accounts
- East: 166

1. Close Q2
2. Plan Q3

| Region | Revenue | Cost |
|:-------|--------:|:----:|
| North  | 251.50  | 164.25 |
| South  | 196.75  | 142 |

> Numbers are unaudited.

\`\`\`js
const total = rows.reduce((a, r) => a + r.revenue, 0);
\`\`\`

Footnote-like text with <em>inline HTML</em> & entities &copy; 2026.

---

![logo](logo.png)
`,
);
put(
  'page.html',
  `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Quarterly report</title>
<style>table { border-collapse: collapse } td { padding: 2px }</style></head>
<body>
<h1 class="title">Quarterly report</h1>
<p>Revenue grew <strong>12%</strong> in <em>North</em>; see <a href="https://example.com/data.csv">the data</a>.</p>
<h2>Highlights</h2>
<ul><li>North: 251.50</li><li>South: 196.75<ul><li>two new accounts</li></ul></li><li>East: 166</li></ul>
<ol><li>Close Q2</li><li>Plan Q3</li></ol>
<h2>Table</h2>
<table id="t"><thead><tr><th>Region</th><th>Revenue</th></tr></thead>
<tbody><tr><td>North</td><td>251.50</td></tr><tr><td>South</td><td>196.75</td></tr><tr><td>East</td><td>166</td></tr></tbody></table>
<blockquote>Numbers are unaudited.</blockquote>
<pre><code class="language-js">const total = rows.reduce((a, r) =&gt; a + r.revenue, 0);</code></pre>
<p>Entities: &copy; &amp; &lt;tag&gt; &nbsp;— Ünïcödé ✓</p>
<img src="logo.png" alt="logo" width="32" height="32">
<!-- a comment -->
</body>
</html>
`,
);
put(
  'config.yaml',
  `# Report configuration
title: Quarterly report
date: 2026-07-01
currency: EUR
precision: 2
regions: &regions
  - North
  - South
  - East
defaults: &defaults
  font: Helvetica
  size: 11
heading:
  <<: *defaults
  size: 18
owners:
  North: Ada Lovelace
  South: "Grace \\"Amazing\\" Hopper"
notes: |
  Numbers are unaudited.
  Second line.
summary: >
  Folded text
  on two lines.
flags: [draft, internal]
ratio: 0.125
empty: ~
`,
);
put(
  'header.ejs',
  '<header><h1><%= title %></h1><p>Prepared for <%= client.name %> on <%= date %></p></header>\n',
);
put(
  'report.ejs',
  `<!DOCTYPE html>
<html><body>
<%- include('header', { title, client, date }) %>
<table>
<% rows.forEach(function (r, i) { -%>
  <tr class="<%= i % 2 ? 'odd' : 'even' %>"><td><%= r.region %></td><td><%= r.revenue.toFixed(2) %></td><td><%= r.owner %></td></tr>
<% }) -%>
</table>
<p>Total: <%= rows.reduce((a, r) => a + r.revenue, 0).toFixed(2) %></p>
<% if (notes.length) { %><ul><% for (const n of notes) { %><li><%= n %></li><% } %></ul><% } %>
<p>Raw: <%- '<b>bold</b>' %> escaped: <%= '<b>bold</b>' %></p>
</body></html>
`,
);
put(
  'header.hbs',
  '<header><h1>{{title}}</h1><p>Prepared for {{client.name}} on {{date}}</p></header>',
);
put(
  'report.hbs',
  `<!DOCTYPE html>
<html><body>
{{> header}}
<table>
{{#each rows}}
  <tr class="{{#if (odd @index)}}odd{{else}}even{{/if}}"><td>{{@index}}</td><td>{{region}}</td><td>{{money revenue}}</td><td>{{owner}}</td></tr>
{{/each}}
</table>
<p>Total: {{money (sum rows "revenue")}}</p>
{{#if notes.length}}<ul>{{#each notes}}<li>{{this}}</li>{{/each}}</ul>{{/if}}
{{#with client}}<p>{{name}} / {{country}}</p>{{/with}}
<p>Raw: {{{raw}}} escaped: {{raw}}</p>
</body></html>
`,
);
