# Document-generator probe: what generators reach for beside the office libraries

Question: an LLM agent in a Node service writes document generators run in an isolate-host sandbox
(no network, no native modules). Beside the office libraries (`../isolate-library-probe`: 49 of 52
routes as in Node), which packages do such programs use, do they run in the guest as in Node, and
where not, what stops them — ranked by how many packages each stop blocks. Probe only, no fix.

Run 2026-12-09, branch at 59468b802 (runtime = `main` 417c711b6; this probe adds no product
change), linux-x64 (WSL2, 20 cores), Node v24.16.0, load average (1 min) 11.7–26 throughout (other
threads' work): wall times are inflated. `echarts-esm` re-run alone with `--memory-limit-mb 512`
(its own `states[]`/`results[]` entry). Result:
`results-2026-12-09.json` (scratch paths read `$TMPDIR/`). `image-size` and `image-size-esm` re-run
after PR #728 (`fs.promises.open`/`FileHandle`) merged, branch at 4d05ca04e (runtime = `main`
f769ad2c6), load 14–21: `results-2026-12-09-image-size-rerun.json`; their rows and stop F below
are that run's, the first run's (stop F) in `results-2026-12-09.json`. `jimp` and `jimp-esm` re-run
with branch `t3/node-buffer-exports` (stop B fixed), main 81ee83da4 merged, load 16–19:
`results-2026-12-09-jimp-rerun.json`; their rows below are that run's. `react-pdf`, `react-pdf-esm`,
`nanoid`, `nanoid-esm` re-run on branch `t3/esm-import-binding-as-node` (PR #746; runtime = `main`
a419b6702 + the import-binding scope fix, writes to an import as on `main`), load 6–10: `results-2026-12-09-react-pdf-rerun.json`; the react-pdf rows and
stop S-a below are that run's (nanoid unchanged), the first run's (stop S-a) in `results-2026-12-09.json`.
`jsdom`, `jose`, `jose-esm`, `html-to-docx`, `html-to-docx-esm` re-run 2026-12-10 on PR #762 (stop C fixed,
ADR-0598; base `main` b62f9555e), under the machine lock: `results-2026-12-10-structured-clone-rerun.json`; their
rows and stop C below are that run's, the first run's (stop C) in `results-2026-12-09.json`.

## Run

```sh
pnpm install && pnpm --filter @riftydev/isolate-host build
node docs/backlog/distribution/reference/isolate-library-probe/probe.mjs \
  --dir docs/backlog/distribution/reference/document-generator-probe --node-runs 5 --min-memory --json out.json [route…]
```

The first probe's `probe.mjs` and `verify/` (its §Run: closure per route, one state per closure,
oracle dir with the same files, `verify.cjs diff`, `--min-memory`), with these additions made for
this probe (defaults keep the first probe's behaviour):

- `--dir`: this directory's `gen/`, `deps/`, `fixtures.cjs`; `// probe-pkg:` / `// probe-ext:`
  lines in a generator name its packages and output extension; `npm ci` names
  `--registry=https://registry.npmjs.org/`.
- `--node-runs 5`: Node runs each generator five times plain (the traced run apart: its preload
  reaches into fflate's worker threads and broke them); exit code, stdout, stderr and every file
  compared with the first run. A file Node writes two ways is compared with ids normalized
  (`diff-ids`), now also for plain text files (uuid's JSON) and EPUB parts.
- Verdicts as the first probe's (`equal` = `= Node`, `silent`, `guest-stops`, `hang`,
  `node-fails`) plus `node-unstable` (Node's runs disagree on exit code, stdout or stderr: none
  here) and `state-refused` (guest exit 0 but `exec` reports `stateRefused`: its files not kept,
  the consumer told).
- `--memory-limit-mb m`: every state's `memoryLimitMb` instead of the size-derived one
  (`2 × maxFsBytes + 64`).
- `verify.cjs`: EPUB `.opf`/`.ncx`/`.xhtml` parts compared as XML text, timestamps masked in an
  `.opf` as in `docProps/core.xml`.

`fixtures.cjs` makes every input in real Node (PNGs by its own writer, a JPEG by jpeg-js, an RSA
key by `crypto.generateKeyPairSync`, Markdown/HTML/CSV/YAML/templates as text); nothing binary is
committed. Generators (`gen/`): one per package of the kind its README shows (files in, a file
out), CommonJS, plus `-esm.mjs` where the package is ES-module-only or dual. ES-module-only
packages (d3-shape, d3-scale, parse5, marked, nanoid, uuid, jose, @noble/hashes,
@react-pdf/renderer) are also taken by `require` from CommonJS, as Node 24 allows. Inputs that
would make Node answer two ways are fixed in the program where the package's API allows it (dates
given, `iat` given, zip `mtime` given, nanoid's file ids by `customRandom` while `nanoid()` is
checked by shape on stdout); uuid v4/v7 and the EPUB's book id stay random and are compared with
ids normalized. `gen/past-*.cjs`: diagnostic routes, not in the table — a program that supplies
what stopped the route (a `structuredClone`, a no-op `markAsUncloneable`, `buffer.constants`) to
see what the package reaches next.

## Selection (npm weekly downloads, `api.npmjs.org/downloads/point/last-week`, 2026-12-01..12-07)

Rule: per category the two most-downloaded in-scope packages; then, for each further use the
brief names in that category that those two leave uncovered, that use's most-downloaded in-scope
package; at most four per category. In scope: pure JS (wasm allowed), no browser, no network.
A use the first probe covers (docx/xlsx/pptx/PDF writing, docx templates, PDF merge, xlsx editing)
is not a further use here.

| category | selected (weekly) | not selected, in scope (weekly) |
|---|---|---|
| images | pngjs (121.8 M), image-size (40.3 M); JPEG codec: jpeg-js (26.2 M); resize/compose: jimp (4.6 M) | file-type 85.9 M (format detection of any file, not a named use), fast-png 22.2 M (PNG, covered by pngjs), bmp-js 9.9 M, @resvg/resvg-wasm 7.7 M (SVG→PNG, not a named use), omggif 6.9 M, gifwrap 4.4 M, upng-js 0.6 M, image-js 0.08 M |
| charts, graphics | d3-shape (145.8 M), d3-scale (112.3 M) — one route, a chart uses both; QR: qrcode (46.6 M); chart spec → SVG: echarts (11.9 M) | d3 38.4 M (umbrella re-exporting both), vega 2.8 M, vega-lite 2.7 M, bwip-js 2.2 M (barcodes: over the cap), @svgdotjs/svg.js 1.2 M, svgdom 0.6 M, qr-image 0.4 M |
| templating | ejs (66.7 M), handlebars (60.7 M) | mustache 27.7 M, eta 12.1 M, pug 6.0 M, nunjucks 5.3 M, liquidjs 4.7 M |
| markdown, HTML | parse5 (273.0 M), jsdom (176.6 M); Markdown → HTML: marked (148.8 M); HTML → Markdown: turndown (19.1 M) | htmlparser2 155.8 M (HTML parsing, covered), dompurify 114.2 M (sanitizing, not a named use; in Node needs a DOM window, jsdom's), unified 103.0 M, highlight.js 62.4 M and katex 51.6 M (not named uses), markdown-it 44.9 M (Markdown → HTML, covered), happy-dom 41.2 M (a DOM, covered by jsdom), cheerio 39.1 M, html-to-text 35.7 M, sanitize-html 20.4 M, remark 11.7 M, showdown 1.7 M |
| data | js-yaml (430.0 M), yaml (345.4 M); XML writing: xmlbuilder (140.8 M); CSV: fast-csv (34.3 M) | sax 144.0 M and fast-xml-parser 120.8 M (XML parsing, not writing), xml2js 69.6 M, @fast-csv/format 34.8 M (fast-csv's own part), csv-parse 31.1 M, papaparse 28.7 M, xmlbuilder2 21.0 M, csv-stringify 14.0 M |
| dates, numbers | date-fns (131.2 M), dayjs (123.6 M); numbers: `Intl` itself (route `intl`, no package) | luxon 65.2 M, moment 54.2 M, moment-timezone 27.4 M, date-fns-tz 15.7 M, numeral 3.6 M, accounting 0.6 M |
| archives | pako (213.7 M), fflate (179.4 M; zip, the named use) | jszip 80.3 M (= Node in the first probe), tar-stream 167.9 M, tar 132.2 M (tar: not a named use), archiver 77.5 M, yauzl 75.9 M, unzipper 47.9 M, adm-zip 34.3 M, yazl 7.9 M |
| ids, hashes | nanoid (423.5 M), uuid (406.4 M); WebCrypto/JWT: jose (261.5 M); hashes: @noble/hashes (166.5 M) | jws 145.3 M and jsonwebtoken 90.5 M (JWT over `node:crypto`, below jose; not run), object-hash 96.9 M, node-forge 59.9 M, hash.js 29.7 M, crypto-js 29.6 M, sha.js 29.5 M, md5 25.6 M, bcryptjs 21.1 M, js-sha256 7.9 M |
| other document formats | @react-pdf/renderer (10.8 M, with react 19.3.1), html-to-docx (0.41 M); EPUB: epub-gen-memory (0.22 M) | xlsx-populate 0.34 M, pdf-merger-js 0.33 M, docx-templates 0.19 M (uses covered by the first probe), officegen 0.06 M, epub 0.01 M; ODT writers: none above 100 a week (simple-odf 81, odt 67) |

Excluded (native, browser or network), not run: sharp 181.2 M (libvips native), @napi-rs/canvas
64.6 M, canvas 12.4 M, skia-canvas 0.4 M, @resvg/resvg-js 9.5 M (native), chartjs-node-canvas
0.4 M (native canvas), chart.js 19.1 M (needs a canvas: a browser or a native one), mermaid
31.0 M (lays out in a browser DOM), highcharts 3.8 M and plotly.js 1.0 M (browser DOM),
jsbarcode 2.8 M (needs a canvas or a DOM document in Node), puppeteer 16.8 M and html-pdf-node
0.06 M (a browser), html-pdf 0.14 M (PhantomJS binary), libreoffice-convert 0.28 M (LibreOffice
binary). pdfjs-dist (68.1 M) is measured by `../isolate-pdf-text-probe`.

29 packages selected (and react 19.3.1 as @react-pdf's peer) plus `Intl`: 47 routes. Lock
`deps/package-lock.json`: 332 packages, every `resolved` on `registry.npmjs.org`.

## Routes (2026-12-09)

Columns: guest `exec` wall ms / Node ms (process start included; Node: first of five runs); smallest
`memoryLimitMb` of the route / of the empty file on the same state (4 MiB bisection, one run;
`—`: not `equal`); Node max RSS MiB; files compared.

| route | package@version (weekly) | covers | result | ms guest / Node | min MiB route / state | Node RSS | files |
|---|---|---|---|---|---|---|---|
| `pngjs.cjs` | pngjs@7.0.0 (121.8 M) | README stream way (`createReadStream().pipe(new PNG)`, `pack().pipe`), `PNG.sync.write`/`read` | = Node | 529 / 140 | 15 / 15 | 59 | 2 |
| `image-size.cjs` | image-size@2.3.0 (40.3 M) | `imageSize(buffer)` PNG/JPEG/SVG/GIF, `imageSizeFromFile` | = Node (re-run after PR #728; first run: stop F) | 503 / 160 | 15 / 15 | 50 | 1 |
| `image-size-esm.mjs` | image-size@2.3.0 | same as `.mjs` | = Node (re-run after PR #728; first run: stop F) | 393 / 140 | 15 / 15 | 56 | 1 |
| `jpeg-js.cjs` | jpeg-js@0.4.4 (26.2 M) | `decode` (typed array), pixels edited, `encode` q85 | = Node | 510 / 200 | 26 / 15 | 84 | 1 |
| `jimp.cjs` | jimp@2.3.0 (4.6 M) | `Jimp.read` JPEG/PNG, resize, crop, greyscale, composite, bitmap font `print`, `write`, `getBuffer('image/jpeg')` | = Node (re-run, stop B fixed; first run: stop B) | 3307 / 530 | 100 / 82 | 98 | 2 |
| `jimp-esm.mjs` | jimp@2.3.0 | read, resize, composite, `write` as `.mjs` | = Node (re-run, stop B fixed; first run: stop B, link error) | 3623 / 330 | 184 / 82 | 85 | 1 |
| `d3-chart.cjs` | d3-shape@3.2.1 (145.8 M), d3-scale@4.0.3 (112.3 M) | line/area/stacked bars/pie as an SVG string; time, band, ordinal scales, ticks — by `require` (ESM-only) | = Node | 437 / 50 | 23 / 15 | 51 | 1 |
| `d3-chart-esm.mjs` | same | line + pie as `.mjs` | = Node | 379 / 60 | 23 / 15 | 51 | 1 |
| `qrcode.cjs` | qrcode@1.5.4 (46.6 M) | `toFile` PNG, `toString` SVG/utf8, `toDataURL` segments, `toBuffer` UTF-8, `create` | = Node | 873 / 260 | 19 / 15 | 61 | 3 |
| `echarts.cjs` | echarts@6.1.0 (11.9 M) | SSR `init(null, null, {renderer:'svg', ssr:true})`, bar+line+pie, two axes, `renderToSVGString` | = Node | 3630 / 180 | 148 / 136 | 70 | 1 |
| `echarts-esm.mjs` | echarts@6.1.0 | SSR bar as `.mjs` | `state-refused` at 258 MiB (R); = Node at 512 | 3894 / 510 (512: 4626 / 1040) | — / 136 | 139 | 0 (512: 1) |
| `ejs.cjs` | ejs@7.0.2 (66.7 M) | `renderFile` with `include`, loops, escaping, `compile`, `render` | = Node | 343 / 30 | 15 / 15 | 47 | 1 |
| `ejs-esm.mjs` | ejs@7.0.2 | `renderFile` (promise) as `.mjs` | = Node | 150 / 30 | 15 / 15 | 48 | 1 |
| `handlebars.cjs` | handlebars@4.7.10 (60.7 M) | `compile` of a file, partial, helpers, `@index`, `with`, `precompile` | = Node | 375 / 70 | 24 / 20 | 58 | 1 |
| `parse5.cjs` | parse5@8.1.1 (273.0 M) | `parse` with locations, tree walk, `parseFragment`, `serialize` — by `require` (ESM-only) | = Node | 1006 / 80 | 30 / 15 | 57 | 1 |
| `parse5-esm.mjs` | parse5@8.1.1 | `parse`, `serialize` as `.mjs` | = Node | 430 / 70 | 30 / 15 | 58 | 1 |
| `jsdom.cjs` | jsdom@31.0.1 (176.6 M) | `new JSDOM(html)`, DOM edits, `getComputedStyle`, `JSDOM.fragment`, `serialize` | = Node (re-run, stop C fixed; first run: stop C, `markAsUncloneable` at `require`) | 4455 / 620 | 101 / 51 | 128 | 1 |
| `marked.cjs` | marked@18.4.1 (148.8 M) | `parse` (GFM), `Marked` with a renderer, `lexer` — by `require` (ESM-only) | = Node | 713 / 150 | 15 / 15 | 50 | 1 |
| `marked-esm.mjs` | marked@18.4.1 | `parse` async as `.mjs` | = Node | 622 / 170 | 15 / 15 | 52 | 1 |
| `turndown.cjs` | turndown@7.2.5 (19.1 M) | `turndown(html)` with a rule, `keep`, `remove` | = Node | 1012 / 140 | 19 / 15 | 59 | 1 |
| `js-yaml.cjs` | js-yaml@5.5.1 (430.0 M) | `load` (anchors, merge, block scalars), `dump` options, `loadAll`, error | = Node | 899 / 150 | 19 / 15 | 49 | 1 |
| `js-yaml-esm.mjs` | js-yaml@5.5.1 | `load`, `dump` as `.mjs` | = Node | 626 / 80 | 19 / 15 | 51 | 1 |
| `yaml.cjs` | yaml@2.9.1 (345.4 M) | `parse`, `parseDocument` (comments kept, `set`/`setIn`), `stringify` | = Node | 436 / 110 | 15 / 15 | 57 | 1 |
| `xmlbuilder.cjs` | xmlbuilder@15.1.1 (140.8 M) | `create` chained `ele`/`att`/`com`/`dat`, `end({pretty})`, object form | = Node | 466 / 40 | 15 / 15 | 54 | 1 |
| `fast-csv.cjs` | fast-csv@5.0.8 (34.3 M) | `parseFile` transform/validate, `writeToPath` (`;`, quoting, BOM), `writeToString`, `format` piped to a file | = Node | 187 / 50 | 15 / 15 | 56 | 2 |
| `date-fns.cjs` | date-fns@4.4.0 (131.2 M) | `addMonths`, `eachWeekOfInterval`, business days, `format` de/ru/ja, `formatDistance`, `formatRelative` | = Node | 980 / 360 | 42 / 37 | 169 | 1 |
| `date-fns-esm.mjs` | date-fns@4.4.0 | `addMonths`, `format` de as `.mjs` | = Node | 1560 / 2280 | 107 / 37 | 400 | 1 |
| `dayjs.cjs` | dayjs@1.11.23 (123.6 M) | plugins utc, timezone (America/New_York, Asia/Tokyo, Europe/Berlin DST), relativeTime, localizedFormat, advancedFormat, isoWeek, customParseFormat; de/fr | = Node | 188 / 50 | 15 / 15 | 57 | 1 |
| `intl.cjs` | — (`Intl`) | `NumberFormat` currency/compact/percent/unit in 5 locales, `DateTimeFormat` 5 time zones, `PluralRules`, `Collator` de/sv, `ListFormat`, `RelativeTimeFormat`, `Segmenter`, `DisplayNames`, default locale | = Node | 127 / 60 | 15 / 15 | 59 | 1 |
| `pako.cjs` | pako@3.0.3 (213.7 M) | `gzip` with header, `ungzip` to string, `deflate`, chunked `Deflate` raw, `inflateRaw` | = Node | 369 / 60 | 15 / 15 | 55 | 2 |
| `pako-esm.mjs` | pako@3.0.3 | `gzip`/`ungzip` as `.mjs` | = Node | 430 / 60 | 19 / 15 | 55 | 1 |
| `fflate.cjs` | fflate@0.8.4 (179.4 M) | `zipSync` (folders, stored PNG, levels, `mtime`), `unzipSync`, `gzipSync`/`gunzipSync` | = Node | 148 / 40 | 15 / 15 | 57 | 2 |
| `fflate-esm.mjs` | fflate@0.8.4 | `zipSync`/`unzipSync` as `.mjs` | = Node | 213 / 40 | 19 / 15 | 57 | 1 |
| `fflate-async.cjs` | fflate@0.8.4 | callback `zip`/`gzip`/`unzip` (worker threads in Node) | stop W (`Worker`) | 237 / 100 | — / 15 | 70 | 1 |
| `nanoid.cjs` | nanoid@6.0.2 (423.5 M) | `nanoid()` ×1000 (shape), `customAlphabet`, seeded `customRandom` — by `require` (ESM-only) | = Node | 250 / 110 | 15 / 15 | 49 | 1 |
| `nanoid-esm.mjs` | nanoid@6.0.2 | same as `.mjs` | = Node | 176 / 120 | 15 / 15 | 50 | 1 |
| `uuid.cjs` | uuid@14.0.3 (406.4 M) | `v4`, `v5`, `v7` order, `validate`, `version`, `parse`/`stringify` — by `require` (ESM-only) | = Node (ids normalized) | 316 / 110 | 15 / 15 | 57 | 1 |
| `uuid-esm.mjs` | uuid@14.0.3 | `v4`, `v5` as `.mjs` | = Node (ids normalized) | 176 / 50 | 15 / 15 | 57 | 1 |
| `jose.cjs` | jose@6.3.1 (261.5 M) | HS256 and RS256 (`importPKCS8`) `SignJWT`, `jwtVerify`, `CompactSign`, JWK thumbprint — by `require` (ESM-only) | stop K (`crypto.subtle`; re-run past C, fixed; first run: stop C) | 488 / 60 | — / 15 | 59 | 1 |
| `jose-esm.mjs` | jose@6.3.1 | HS256 `SignJWT`, `jwtVerify` as `.mjs` | stop K (re-run; first run: stop C) | 225 / 50 | — / 15 | 59 | 1 |
| `noble-hashes.cjs` | @noble/hashes@2.5.0 (166.5 M) | sha256/512, sha3, blake3, hmac, pbkdf2 checksums — by `require` (ESM-only) | = Node | 683 / 100 | 23 / 15 | 62 | 1 |
| `noble-hashes-esm.mjs` | @noble/hashes@2.5.0 | sha256 as `.mjs` | = Node | 324 / 70 | 15 / 15 | 56 | 1 |
| `react-pdf.cjs` | @react-pdf/renderer@4.9.2 (10.8 M), react@19.3.1 | `createElement` tree, `StyleSheet`, image by path, page numbers, `renderToFile` — by `require` (ESM-only) | = Node (re-run after the import-binding scope fix; first run: stop S-a) | 1960 / 230 | 152 / 55 | 104 | 1 |
| `react-pdf-esm.mjs` | same | `renderToBuffer` as `.mjs` | = Node (re-run after the import-binding scope fix; first run: stop S-a) | 1717 / 210 | 149 / 55 | 99 | 1 |
| `html-to-docx.cjs` | html-to-docx@2.0.0 (0.41 M) | `HTMLtoDOCX(html, header, options, footer)`, data-URL image, page numbers | = Node, image name normalized (re-run, stop C fixed; first run: stop C, `structuredClone` at load) | 1233 / 190 | — / 29 | 79 | 1 |
| `html-to-docx-esm.mjs` | html-to-docx@2.0.0 | `HTMLtoDOCX(html)` as `.mjs` | = Node (re-run, stop C fixed; first run: stop C) | 1206 / 190 | 43 / 29 | 80 | 1 |
| `epub-gen-memory.cjs` | epub-gen-memory@1.1.2 (0.22 M) | `epub(options, chapters)` EPUB 3, cover as a `File`, three chapters | = Node (ids normalized) | 1000 / 180 | 28 / 20 | 84 | 1 |

Diagnostic routes past a first stop (first run; program-supplied, not counted; each a reduced program, not
the route's whole program): `past-jsdom` (no-op `markAsUncloneable`; `new JSDOM`, DOM edits,
`serialize`) = Node, 11996 / 1300 ms, 96 / 51 MiB; `past-html-to-docx` (`structuredClone` as a JSON
round trip; a page only, no image, header or footer) = Node; `past-jimp` (`buffer.constants` = Node
v24's values; read, resize, `getBuffer`) = Node; `past-jose` (`structuredClone` supplied) passes
`new SignJWT`, then stops in `.sign` at `crypto.subtle` (`lib/key.js:145`, `rawKey`); verify not
reached.

**Totals**: 47 routes over 29 packages and `Intl` — **43 `= Node`** (4 with ids normalized; jsdom's and html-to-docx's 3 after stop C was fixed (PR #762); image-size's 2 re-run after PR #728, jimp's 2 with stop B fixed, @react-pdf/renderer's 2 after the import-binding scope fix),
**0 silent, 0 hang, 0 `node-fails`, 0 `node-unstable`**, 3 `guest-stops` (all loud), 1
`state-refused` (`echarts-esm`, `= Node` with `memoryLimitMb` 512). By package: 27 run every route
as in Node (pngjs, image-size, jpeg-js, jimp, d3-shape, d3-scale, qrcode, echarts, ejs, handlebars, parse5, marked,
turndown, js-yaml, yaml, xmlbuilder, fast-csv, date-fns, dayjs, pako, nanoid, uuid, @noble/hashes,
epub-gen-memory, @react-pdf/renderer, jsdom, html-to-docx) — echarts's `.mjs` with a larger `memoryLimitMb`; fflate's synchronous API as in
Node, its callback API stopped; 1 stopped: jose (at K). Every `= Node` route's main output passes `verify any`
on both sides. Node's five runs agree on exit code, stdout and stderr on every route; files differ
between Node runs only by random ids (uuid, EPUB book id: normalized) and, in html-to-docx's
docx, a random 32-hex image name per run (the probe's `diff-ids` does not normalize it: the run reports
`html-to-docx.cjs` `silent` on that name alone, both parts and Node's own second run differ by it;
`isolate-host/tests/structured-clone-consumers.test.ts` compares the parts with it masked).

## Stops, by weight

Weight = packages the stop blocks (weekly downloads of those packages). Each has a library-free
repro run on live Node v24.16.0 and in the guest (sandbox `exec`, same commit).

| # | stop | blocks | compat | owner |
|---|---|---|---|---|
| C | structured clone: `structuredClone`, `worker_threads.markAsUncloneable` — fixed by PR #762 (ADR-0598), re-run: jsdom and html-to-docx all routes = Node, jose to K | 0 (first run: jose 261.5 M, jsdom 176.6 M, html-to-docx 0.41 M; 5 routes) | `isolate-host.md` "`structuredClone`; …" ⚠️ | done (ADR-0598) |
| K | `crypto.subtle` | 1: jose (261.5 M) — every JWT/JWS sign or verify | `isolate-host.md` "Web streams, … `crypto.subtle`" ❌ | `distribution/isolate-guest-crypto-subtle` (consumer added) |
| F | `fs.promises.open` read `undefined` — fixed by PR #728, re-run: image-size both routes = Node | 0 (first run: image-size, 40.3 M) | `fs.md` "`fs.promises.open` / `FileHandle`" ⚠️ | done (`runtime-js/fs-promises-filehandle`, PR #728) |
| S-a | ESM import-binding rewriter: a `var` in a nested block does not shadow an import (silent class; loud form here) — fixed on branch `t3/esm-import-binding-as-node`, re-run: @react-pdf/renderer both routes = Node | 0 (first run: @react-pdf/renderer, 10.8 M, 2 routes) | `modules.md` §Known limitations (corrected) | done (scope model + generated corpus, parity `modules/esm-import-binding-corpus-*`) |
| B | `require('buffer').constants` read `undefined` — fixed by branch `t3/node-buffer-exports`, re-run: jimp both routes = Node | 0 (first run: jimp, 4.6 M; beyond this probe tar@8 `extractSync` of a gzip, now = Node in `isolate-host/tests/buffer-exports.test.ts`) | `buffer.md` "`node:buffer` `kMaxLength`, `kStringMaxLength`, `constants`" ✅ | done (PR #743) |
| W | `worker_threads.Worker` | 0 packages whole: fflate's callback API (its sync API = Node) | `isolate-host.md` "Child processes, worker threads" ❌ | `distribution/isolate-guest-worker-threads` (filed now: no owner) |
| R | end state not captured at the probe's `memoryLimitMb` (258) | 0: echarts as `.mjs` (`= Node` at 512; CommonJS 148) | `isolate-host.md` "End state over `maxFsBytes`, too large to capture, …" ⚠️ | consumer setting (`memoryLimitMb`) |

Repros (Node → guest):

- **C** (first run, before PR #762) `console.log(JSON.stringify(structuredClone({ a: [1, { b: new Date(0) }] })))` →
  `{"a":[1,{"b":"1970-01-01T00:00:00.000Z"}]}` → exit 1 `NotImplementedError: Not implemented:
  isolate-host.structuredClone`. `require('node:worker_threads').markAsUncloneable({})` → returns →
  `NotImplementedError: … isolate-host.worker_threads.markAsUncloneable`. Sites: jsdom → undici
  `lib/web/cache/cachestorage.js:20` at `require('jsdom')`; html-to-docx `dist/index.cjs:124` at
  load; jose `lib/jwt_claims_set.js:130` in the `new SignJWT` constructor.
- **K** `crypto.subtle.digest('SHA-256', new Uint8Array([1])).then(b => console.log(Buffer.from(b).toString('hex').slice(0, 16)))`
  → `4bf5122f344554c5` → `NotImplementedError: … isolate-host.crypto.subtle`. jose's site:
  `lib/key.js:145` (`rawKey`, the HMAC key import), reached once C is supplied (`past-jose`; since PR #762
the routes themselves).
  `crypto.getRandomValues`/`randomUUID` = Node (nanoid, uuid).
- **F** (first run, before PR #728) `console.log(typeof require('fs').promises.open)` → `function` →
  `undefined`; then
  `fs.promises.open is not a function` (image-size `dist/cjs/fromFile.js:52`); from the `.mjs` the
  message names the rewritten access (`(__m0(...).open) is not a function`, the ESM transform's
  name leaking into a user-visible message). After PR #728: `function` in the guest, and an
  `open`/`read`/`close` round trip prints as Node.
- **S-a** x.mjs `export const x = 1;`, d.mjs `import * as n from './x.mjs'; function l(c) { if (c) { var n = 1; } else n = {}; return n; } console.log(typeof l(0));`
  → `object` → exit 1 `ReferenceError: Invalid left-hand side in assignment`; its silent form
  `… if (c) { var n = 1; } return n; } console.log(l(0));` → `undefined` → the namespace object,
  exit 0. Site: `@react-pdf/reconciler/lib/reconciler-23.js` (the shape of rollup's
  `getAugmentedNamespace`, `else n={}` with `import * as n from "scheduler"`). Sibling found by the
  same table: a write to an import binding does not throw
  (`runtime-js/esm-import-binding-write-no-throw`, 16 forms, 12 silent; not fixed with S-a).
- **B** `const b = require('node:buffer'); console.log(typeof b.constants, b.constants && b.constants.MAX_LENGTH)`
  → `object 9007199254740991` → `undefined undefined`; `import { constants } from 'node:buffer'` →
  link `SyntaxError: The requested module 'node:buffer' does not provide an export named
  'constants'`. Site: `@jimp/pngjs/dist/commonjs/zlib.js:60` (`maxOutputLength`), rethrown by
  `zlib-stream.js:32` as `Invalid compressed data: …` (reads as a corrupt PNG).
- **W** `new (require('node:worker_threads').Worker)('…postMessage(42)', { eval: true })` →
  `from worker 42` → `NotImplementedError: … isolate-host.worker_threads.Worker`. Site: fflate
  `lib/node.cjs:48`.

Ranking for what to build next, by packages a fix makes run as in Node (C fixed since): K (jose) > W (an API of a
package whose other API works) > R (a setting). `crypto.subtle`: of the packages a document
generator takes here, only jose needs it (JWT/JWS).

## Costs (2026-12-09, load 11.7–26)

- Wall time: guest `exec` 0.13–6.2 s per route against Node's 0.03–2.3 s (process start included);
  the empty file on the same state 0.05–1.2 s (`states[].noopExecMs`), 83 ms median on an empty
  sandbox. The large states set it: echarts (62 MiB of files) 0.9 s empty, 3.6 s CommonJS route.
- `memoryLimitMb`: the state sets it, as in the first probe — 15 MiB empty for most closures,
  routes 15–30; echarts 136 / 148, jimp 82, jsdom 51 / 101 (re-run past stop C), @react-pdf 55,
  date-fns's `.mjs` 107 on a 37 state (its index imports every function: Node's RSS 400 MiB,
  2.3 s). echarts as `.mjs` does not fit the probe's 258 (state not captured), fits 512.
- States: 29 distinct closures in the main run (one more for the 512 re-run), up to 62 MiB of
  files (gzip up to 12.6 MiB), `snapshotFs` 0–113 ms.

## Not verified

- Browser hosts for the @react-pdf routes (the import-binding corpus sample runs there:
  `node-file-parity` rows `esm-import-binding-corpus-sample*`); visual
  rendering of the outputs (bytes, parts and readers compared).
- jose past K.
- Minimum `memoryLimitMb` of `echarts-esm` (fits 512, not 258; not bisected).
- The diagnostic routes are not runs of the packages as their users would write them.
