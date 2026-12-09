# Library probe: office libraries in an isolate-host sandbox

Question: do the office libraries (pptxgenjs, pdf-lib, docx, exceljs, pdfkit) and the packages
written beside them run in an isolate guest as in Node (CommonJS and ES modules, no network), and
where not, what stops them. Probe only: no consumer path builds a state from `node_modules`
(`NotImplementedError('isolate-host.sandbox-template')` for a snapshot), so `probe.mjs` lays each
generator's package closure into rifty's FS in the consumer realm at `/workspace/node_modules` and
starts `createSandbox({ snapshot, maxFsBytes })` with a raised `memoryLimitMb` per `exec`
(ADR-0568), building the snapshot with the host package's internal `dist/codec.js` (`MemoryFsSync`
+ `snapshotFs`, ADR-0567). Three runs:

- **2026-12-09** (§Routes (2026-12-09)): the 52 routes again on `main` `d9d68ffab`, same machine;
  `results-routes-2026-12-09.json`. Today's state.
- **2026-12-07** (§Routes (2026-12-07), history): routes the canonical generators do not touch, the canonical programs
  as ESM, eight more packages. `main` `5dbf7d077`, linux-x64 (WSL2, 20 cores), Node v24.16.0;
  `results-routes.json`.
- **2026-11-24** (§Result and below): one canonical generator per library (four libraries),
  `origin/main` b3731e9c0, M3 Pro; evidence files `results-npm-ci.json`, `results-artifact.json`,
  `results-after-egress-modules.json`, made by that day's `probe.mjs` (one state for the whole
  tree; git history).

## Run

```sh
pnpm install && pnpm --filter @riftydev/isolate-host build
node docs/backlog/distribution/reference/isolate-library-probe/probe.mjs --min-memory --json out.json [route…]
# node_modules from a produceDependencySnapshot artifact instead of npm ci (not re-run since 2026-11-24):
node docs/backlog/distribution/reference/isolate-library-probe/produce-artifact.mjs https://registry.npmjs.org/ /tmp/deps.tar.gz
node docs/backlog/distribution/reference/isolate-library-probe/probe.mjs --deps-artifact /tmp/deps.tar.gz
# second OOXML reader (python-pptx 1.0.2, python-docx 1.1.2, openpyxl 3.1.5), canonical outputs
# only (not re-run since 2026-11-24):
node docs/backlog/distribution/reference/isolate-library-probe/probe.mjs --keep pptx docx xlsx   # prints the kept dir
python3 -I docs/backlog/distribution/reference/isolate-library-probe/verify/verify.py <kept>/guest-*/probe.* <kept>/oracle-*/out/*/probe.*
```

1. `npm ci` of `deps/` (the libraries) and `verify/` (readers) into a temp dir; both locks resolve
   on `registry.npmjs.org` only.
2. `fixtures.cjs` makes the routes' inputs in real Node (images, a font, PDFs, docx/xlsx files);
   it names each one's origin. Nothing is committed but the code that makes them.
3. Per generator `gen/<route>.cjs|.mjs`: its closure — the packages its source names (literal
   `require`/`require.resolve`/`import` specifiers, a `// probe-deps:` line) and their
   dependencies, each at its own path in the npm tree — plus `fixtures/`, as one state (sandbox) and
   one oracle dir with the same files. Routes sharing a closure share a state.
4. Oracle: `node gen/<route> out/<route>/probe.<ext>` under `/usr/bin/time` (wall time, max RSS,
   process start included), then once more under `trace.cjs` (builtins loaded with their
   `node_modules` frames, web globals read) into `out-trace/<route>/` — a second Node run, so its
   files diffed with the first show what differs between two Node runs.
5. Guest: the same command through `sandbox.exec` (`timeoutMs` 180 000).
6. Comparison (`outcome`): exit code, stdout, stderr byte-equal, and every file the run wrote under
   `out/<route>/`, guest vs Node, through `verify/verify.cjs diff`: OOXML/ZIP part by part (XML as
   text, ISO timestamps masked in `docProps/core.xml` only; binary parts as bytes; a nested package
   per entry); PDF as text with Flate streams inflated and `D:` dates, `/ID`, `/Length`, `startxref`
   masked (xref offsets compared); anything else as bytes. ZIP CRCs checked; ZIP container metadata
   (entry order, compression, entry dates) is not compared. A file that also differs between Node's two runs is
   compared again with random ids normalized (`diff-ids`: each GUID and docx 21-character `rId…`
   replaced by its order of first appearance in the package — one numbering per side across all
   parts — so a reference in one part must still agree with its declaration in another) — equal
   only when Node's two runs are equal that way too. `equal` = all of these and step 7's readers
   accept both main outputs; `silent` = exit 0 and something differs; `guest-stops` = guest
   non-zero or killed; `hang` = guest timeout; `node-fails` = Node itself non-zero, or its main
   output refused by its reader.
7. Validity, besides the diff: `verify.cjs` reads Node's and the guest's main output with a reader
   that is not the generator (canonical generators: the expected content, as on 2026-11-24; every
   other route: `any` — xlsx SheetJS 0.18.5 cells, docx mammoth 1.11.0 text, pptx slide list, PDF
   pdf-lib page count, fails on an empty document).
8. `--min-memory`: smallest `memoryLimitMb` (4 MiB bisection, one run) of each state's empty file
   and of each `equal` route.

`gen/diag*.cjs` print one line per surface; the probe lists the lines that differ from Node's
(`differs`: the guest's, `nodeOnly`: Node's). Run-to-run noise there: sizes of docx
`Packer.toBlob`/`toBuffer`/… and exceljs `writeBuffer` can differ by a byte (those lines compare
sizes only; seen again 2026-12-07: docx `toBuffer`/`toString`/`toBlob`/`toArrayBuffer`, exceljs
`writeFile`/`writeBuffer`, one byte).

## Routes (2026-12-09)

`main` `d9d68ffab` (after PR #612 sha512/sha384, #619 one `Function`, #632 stdout/stderr as core
streams, #658 `URL`/`URLSearchParams`, #664 ES module files and `require(esm)`), linux-x64 (WSL2,
20 cores), Node v24.16.0; `results-routes-2026-12-09.json` (scratch paths in it read `$TMPDIR/`).
Run as §Run, every route, `--min-memory --json`, `TMPDIR` in the session's scratch dir; load
average (1 min) 11–20 throughout (other threads' browser tests): wall times are inflated against
2026-12-07.

Libraries and the eight more packages (selection rule, versions): as 2026-12-07, below. Columns:
guest `exec` wall ms / Node ms (process start included); smallest `memoryLimitMb` of the route /
of the empty file on the same state; Node max RSS MiB; files compared.

| route | covers | result | ms guest / Node | min MiB route / state | Node RSS | files |
|---|---|---|---|---|---|---|
| `docx.cjs` docx@9.15.3 | canonical: heading, runs, table, PNG | = Node | 1167 / 130 | 65 / 57 | 70 | 1 |
| `docx-esm.mjs` docx@9.15.3 | canonical as `.mjs` | = Node (was stop D1) | 995 / 120 | 97 / 57 | 70 | 1 |
| `docx-images.cjs` docx@9.15.3 | `ImageRun` from `fs.readFileSync` (PNG, alpha PNG, JPEG), floating, alt text | = Node | 1112 / 100 | 65 / 57 | 71 | 1 |
| `docx-layout.cjs` docx@9.15.3 | tables (spans, widths, shading), header/footer page numbers, numbering, TOC, hyperlinks, bookmark, footnote, landscape section, styles | = Node (ids normalized) | 774 / 90 | 65 / 57 | 70 | 1 |
| `docx-packer.cjs` docx@9.15.3 | every `Packer.*`: toBuffer (+prettify), toBase64String, toString, toArrayBuffer, toBlob, pack, toStream→`fs.createWriteStream` | = Node | 1060 / 170 | 65 / 57 | 77 | 8 |
| `docx-patch.cjs` docx@9.15.3 | `patchDocument` of a docx read from disk: text, paragraphs, image, table | = Node | 1216 / 150 | 65 / 57 | 72 | 2 |
| `docxtpl.cjs` docxtemplater@3.71.1 | PizZip + Docxtemplater: tags and a loop rendered, `generate({type:"nodebuffer"})` | = Node | 683 / 150 | 24 / 20 | 68 | 1 |
| `jspdf.cjs` jspdf@4.2.1 | text, fonts, shapes, PNG/JPEG, TTF via VFS, link, `output("arraybuffer")`, `save()` to a file | = Node | 1421 / 90 | 103 / 96 | 70 | 2 |
| `jszip-roundtrip.cjs` jszip@3.10.2 | build (folders, DEFLATE level, STORE), `generateAsync`, `generateNodeStream`→file, edit a docx part, load back | = Node | 566 / 90 | 19 / 15 | 61 | 3 |
| `mammoth-read.cjs` mammoth@1.13.1 | `extractRawText({path})`, `convertToHtml({buffer})` with a style map | = Node | 786 / 150 | 28 / 24 | 69 | 1 |
| `pdf.cjs` pdf-lib@1.17.1 | canonical: standard font, text, rectangle, PNG, metadata | = Node | 1286 / 130 | 60 / 55 | 70 | 1 |
| `pdf-esm.mjs` pdf-lib@1.17.1 | canonical as `.mjs` | = Node (was stop D1) | 1771 / 150 | 60 / 55 | 72 | 1 |
| `pdf-fonts.cjs` pdf-lib@1.17.1 | 14 standard fonts, Roboto TTF via fontkit (subset, full), widths, WinAnsi refusal | = Node | 2599 / 360 | 79 / 63 | 106 | 1 |
| `pdf-forms.cjs` pdf-lib@1.17.1 | load a form, fill text/checkbox/dropdown, `updateFieldAppearances`, flatten; create radio/option list | = Node | 1508 / 160 | 60 / 55 | 74 | 2 |
| `pdf-forms-save.cjs` pdf-lib@1.17.1 | load a form, `setText`, `check()`, `save()` | = Node | 1496 / 180 | 60 / 55 | 69 | 1 |
| `pdf-images.cjs` pdf-lib@1.17.1 | `embedPng` (RGB, alpha), `embedJpg`, opacity, rotation, lines, ellipse, SVG path | = Node | 1566 / 130 | 60 / 55 | 66 | 1 |
| `pdf-jpg-pooled.cjs` pdf-lib@1.17.1 | `embedJpg(fs.readFileSync(f))` of a small JPEG read after another small file | = Node (was silent S1; re-run below) | 1054 / 100 | 60 / 55 | 63 | 1 |
| `pdf-modify.cjs` pdf-lib@1.17.1 | load, draw on a page, insert/remove/rotate, `copyPages` merge, `embedPage`, attachment, metadata, no object streams, `saveAsBase64` | = Node | 1868 / 220 | 60 / 55 | 73 | 2 |
| `pdfkit.cjs` pdfkit@0.17.2 | README way: `pipe(fs.createWriteStream)`, bundled AFM fonts (incl. Symbol, ZapfDingbats), text options, vector graphics, gradient, opacity | = Node | 1745 / 170 | 52 / 47 | 76 | 1 |
| `pdfkit-annotations.cjs` pdfkit@0.17.2 | links, note, highlight, nested outline, named destination, `goTo`, lists, columns, buffered pages | = Node | 1368 / 150 | 52 / 47 | 74 | 1 |
| `pdfkit-esm.mjs` pdfkit@0.17.2 | core as `.mjs` | = Node (was stop D1) | 1711 / 130 | 64 / 47 | 76 | 1 |
| `pdfkit-images.cjs` pdfkit@0.17.2 | PNG, alpha PNG (zlib inflate for SMask), JPEG, by path and buffer, fit/cover/scale, `openImage` | = Node | 1281 / 130 | 54 / 47 | 73 | 1 |
| `pdfkit-latest.cjs` pdfkit@0.21.0 | core on pdfkit 0.21.0 (npm latest; pdfmake's copy, by path) | = Node (was stop D2) | 1382 / 140 | 86 / 55 | 68 | 1 |
| `pdfkit-ttf.cjs` pdfkit@0.17.2 | `registerFont` TTF by path and by buffer, Unicode, kerning, `compress:false`, chunks from `data` events | = Node | 1847 / 210 | 52 / 47 | 78 | 1 |
| `pdfmake.cjs` pdfmake@0.3.16 | README way: Roboto from the package, styles, columns, table, lists, image by path, QR, canvas, `write(out)` | = Node (was stop D2) | 2527 / 310 | 92 / 55 | 88 | 1 |
| `pdfparse-read.cjs` pdf-parse@2.4.5 | `new PDFParse({data})`, `getText()`, `getInfo()` | stop D3 | 1827 / 320 | — / 182 | 97 | 0 |
| `pptx.cjs` pptxgenjs@4.0.1 | canonical: text, shape, table, bar chart, PNG data, `writeFile` | = Node | 837 / 120 | 33 / 29 | 69 | 1 |
| `pptx-bundle.cjs` pptxgenjs@4.0.1 | canonical over `dist/pptxgen.bundle.js` (browser bundle) | = Node | 1577 / 120 | 33 / 29 | 75 | 1 |
| `pptx-charts.cjs` pptxgenjs@4.0.1 | 9 chart types + combo with secondary axes, labels, colors (Math.random seeded) | = Node | 741 / 100 | 33 / 29 | 75 | 1 |
| `pptx-esm.mjs` pptxgenjs@4.0.1 | canonical as `.mjs` | = Node (was stop D1) | 709 / 80 | 50 / 29 | 72 | 1 |
| `pptx-handled.cjs` pptxgenjs@4.0.1 | canonical + `unhandledRejection` listener (2026-11-24 route) | = Node | 1400 / 90 | 33 / 29 | 69 | 1 |
| `pptx-images.cjs` pptxgenjs@4.0.1 | images: base64 PNG/JPEG data, by `path` (PNG alpha, JPEG), contain/cover/crop, rounding, link | = Node | 1623 / 160 | 33 / 29 | 69 | 1 |
| `pptx-masters.cjs` pptxgenjs@4.0.1 | custom layout, slide master (background by path, placeholder, slide number), notes, sections, hidden, RTL | = Node (ids normalized) | 1744 / 150 | 33 / 29 | 67 | 1 |
| `pptx-notnode.cjs` pptxgenjs@4.0.1 | canonical, `process.release.name` patched (2026-11-24 route) | = Node | 1941 / 160 | 33 / 29 | 62 | 1 |
| `pptx-outputs.cjs` pptxgenjs@4.0.1 | every `write({outputType})` incl. default/`blob`/`STREAM`, `stream()`, `writeFile({compression})` | = Node | 2056 / 510 | 33 / 29 | 79 | 10 |
| `pptx-richtext.cjs` pptxgenjs@4.0.1 | runs, bullets, hyperlinks, fonts, shadow, vertical, fit, shapes with text | = Node | 2127 / 230 | 33 / 29 | 67 | 1 |
| `pptx-tables.cjs` pptxgenjs@4.0.1 | colspan/rowspan, borders, fills, `colW`, `autoPage` over 60 rows | = Node | 1549 / 180 | 33 / 29 | 68 | 1 |
| `pptx-write.cjs` pptxgenjs@4.0.1 | canonical, `write({outputType:"nodebuffer"})` | = Node | 1681 / 190 | 33 / 29 | 68 | 1 |
| `sheetjs-read.cjs` xlsx@0.18.5 | `readFile` (dates, formulas), `sheet_to_json`/`_formulae`/`_csv`, merges | = Node | 1871 / 240 | 54 / 37 | 79 | 1 |
| `sheetjs-write.cjs` xlsx@0.18.5 | `writeFile` xlsx from AOA/JSON with a formula; `write` xls, ods, csv | = Node | 2002 / 250 | 54 / 37 | 80 | 4 |
| `xlsx.cjs` exceljs@4.4.0 | canonical: columns, rows, formula, date, PNG, `writeFile` | = Node | 2964 / 460 | 105 / 95 | 88 | 1 |
| `xlsx-browser.cjs` exceljs@4.4.0 | canonical over `dist/exceljs.min.js` | stop D5 | 3318 / 120 | — / 95 | 68 | 1 |
| `xlsx-csv.cjs` exceljs@4.4.0 | `csv.writeFile` with options (`;`, quoting, BOM, dateFormat), `writeBuffer`, `readFile` with parser options, `read(fs.createReadStream)` | = Node | 2593 / 260 | 105 / 95 | 83 | 2 |
| `xlsx-esm.mjs` exceljs@4.4.0 | canonical as `.mjs` | = Node (was stop D1) | 2713 / 270 | 105 / 95 | 89 | 1 |
| `xlsx-features.cjs` exceljs@4.4.0 | styles, number formats, merges, rich text, validation, conditional formats, shared/array formulas, defined name, autofilter, freeze, notes, table, page setup | = Node (ids normalized) | 2285 / 260 | 105 / 95 | 88 | 1 |
| `xlsx-images.cjs` exceljs@4.4.0 | `addImage` by filename (PNG, JPEG) and buffer, tl/ext anchor, image link, background | = Node | 2134 / 260 | 105 / 95 | 91 | 1 |
| `xlsx-load.cjs` exceljs@4.4.0 | `xlsx.load(bytes)`, values back, modify, `writeFile`, `readFile` | = Node | 2354 / 290 | 105 / 95 | 90 | 1 |
| `xlsx-protect.cjs` exceljs@4.4.0 | `worksheet.protect(password)` | silent on the random salt only (`hashValue`/`saltValue`; Node differs from Node there too; Node recomputes the guest's hash from its salt) | 2228 / 240 | — / 95 | 89 | 1 |
| `xlsx-stream-read.cjs` exceljs@4.4.0 | `stream.xlsx.WorkbookReader` (`for await` sheets and rows) | node-fails N1 (Node races itself; guest prints Node's passing stdout) (was = Node) | 2016 / 250 | — / 95 | 82 | 0 |
| `xlsx-stream-write.cjs` exceljs@4.4.0 | `stream.xlsx.WorkbookWriter` to a file, 100 000 rows × 6 | = Node | 6141 / 2120 | 112 / 95 | 201 | 1 |
| `xlsx-workbook.cjs` exceljs@4.4.0 | canonical over `exceljs/lib/doc/workbook` (2026-11-24 route) | = Node | 1578 / 140 | 99 / 95 | 72 | 1 |
| `xlsx-workbook-file.cjs` exceljs@4.4.0 | same, `writeFile` | = Node | 1693 / 140 | 99 / 95 | 73 | 1 |

Totals: 52 routes (5 `diag*` files apart) — **49 run as in Node**: 48 `= Node` and `xlsx-protect`,
whose only difference is its random salt (by the probe's rule `silent`; counted with Node because
two Node runs differ in the same two attributes and Node recomputes the guest's `hashValue` from the
guest's `saltValue`, byte-equal; every other part equal with `docProps/core.xml` dates masked).
0 silent, 0 hang, 2 loud stops (D3, D5; both declared), 1 `node-fails` (N1: Node itself fails
this run; the guest prints the output Node prints when it does not fail — not counted in the 49).
Every `= Node` route's main output passes `verify` on both sides (`xlsx-stream-read` writes no file).
`diag*`: `diag-function-identity` differs only in `read globalThis.Function` (declared ceiling,
2026-12-07 §U1); `diag-outputs` in docx `Packer.toBuffer` size by one byte (known noise, §Run).

Changed since 2026-12-07:

- `pptx-esm`, `docx-esm`, `xlsx-esm`, `pdf-esm`, `pdfkit-esm`: stop D1 → `= Node` — PR #664 (ES
  module files, ADR-0557).
- `pdfkit-latest`, `pdfmake`: stop D2 → `= Node` — PR #664 (`require(esm)` of fontkit 3).
- `xlsx-stream-read`: `= Node` → `node-fails` — Node's own race, not the guest (N1).
- `pdf-jpg-pooled`: silent S1 → `= Node` — the Buffer pool as Node (branch `t3/buffer-pool-as-node`),
  this route alone re-run on that branch, same machine; `results-pdf-jpg-pooled-pool.json`.

### Stops, by weight (2026-12-09)

**Silent**

None. S1 `pdf-jpg-pooled` (this run: guest `byteOffset 0 0 178` / `embedded 16 16`, a different
PDF) is `= Node` since the Buffer pool as Node: re-run stdout `byteOffset 0 168 8192` / `refused SOI
not found in JPEG` both sides, PDF equal.

**Hang / false success**: none.

**Node fails** — not rifty's

- **N1** `xlsx-stream-read` — Node exit 1: `TypeError: Cannot read properties of undefined (reading
  'sheets')` (exceljs 4.4.0 `lib/stream/xlsx/workbook-reader.js:303`). The fixture's `xl/workbook.xml`
  is its last zip entry; worksheets before it go to `tmp` files, and in a failing run Node's entry
  loop ends without reaching `xl/workbook.xml` (with `entries: 'emit'`: shared-strings, styles,
  worksheet 1, no workbook), so `this.model` is unset. Timing-dependent, live Node v24.16.0 on the
  same tree: with `TMPDIR` in the scratch dir 30 of 30 runs fail, with `/tmp` 1 of 40 (2026-12-07 ran
  with `/tmp`). Guest: exit 0 in this run and a second one (`--keep`), stdout byte-equal to a
  passing Node run. No rifty owner (an exceljs race); the route's verdict needs several Node runs.

**Declared loud**

- **D3** `pdfparse-read` — on `main` now as on the 2026-12-07 branch re-run: pdf.js warns `Cannot
  access the require function: "TypeError: process.getBuiltinModule is not a function"`, then
  `ReferenceError: DOMMatrix is not defined` at load (`dist/pdf-parse/cjs/index.cjs:1:191957`); Node
  prints the text. Repro: `console.log(typeof process.getBuiltinModule('module').createRequire)` —
  Node `function`, guest `TypeError: process.getBuiltinModule is not a function`. Compat
  `isolate-host.md` row "`process.getBuiltinModule`" ❌; owner `runtime-js/process-get-builtin-module`,
  then `@napi-rs/canvas` itself (native, not a goal; `distribution/isolate-host-pdf-text-extraction`).
- **D5** `xlsx-browser` — `NotImplementedError: isolate-host.crypto.subtle` at `require`
  (`exceljs.min.js:22`, bundled crypto-browserify pbkdf2). Repro: `typeof crypto.subtle.digest` —
  Node `function`, guest the same `NotImplementedError`. Compat `isolate-host.md` ceiling row
  (`crypto.subtle` ❌); owner `distribution/isolate-guest-crypto-subtle` (filed 2026-12-09: no item
  owned it). Weight low: Node users take exceljs's main entry (`= Node`).

### Costs (2026-12-09, under load 11–20)

- Wall time: guest `exec` 0.57–3.3 s per route against Node's 0.08–0.51 s (`xlsx-stream-write`
  apart: 6.1 s vs 2.1 s, `= Node`, 100 000 rows); the empty file on the same state 0.17–2.5 s
  (`states[].noopExecMs`), 54 ms median on an empty sandbox. Routes with an unchanged verdict:
  median 1.6× their 2026-12-07 guest time (0.65–4.0×), in line with the load.
- `memoryLimitMb`: still set by the state — CommonJS routes 4–17 MiB above their state's empty file
  (pptxgenjs 29 / 33; pdf-lib 55 / 60, fonts 63 / 79; docx 57 / 65; exceljs 95 / 99–112; pdfkit
  0.17.2 47 / 52–54; jszip 15 / 19). ES module entries cost more on three closures: `docx-esm` 97
  (CJS 65), `pptx-esm` 50 (33), `pdfkit-esm` 64 (52); `pdf-esm` 60 and `xlsx-esm` 105 as CJS.
  pdfkit 0.21.0 / pdfmake (fontkit 3 by `require(esm)`): 86 / 92 on a 55 state. Empty-file floors
  rose 0–4 MiB since 2026-12-07 (pdfkit 44 → 47, mammoth 20 → 24); pdf-parse's 182 unchanged.
  One bisection run each: approximate.
- States: 14 distinct closures, 1.8–85 MiB of files (gzip 0.5–26.7 MiB), `snapshotFs` 5–189 ms.

### Not verified (2026-12-09)

- Browser hosts; `--deps-artifact` and the python readers (not re-run since 2026-11-24); a consumer
  template for these closures; visual rendering of the outputs.
- N1 in the guest beyond two runs (its temp files live in the sandbox's own FS).

## Routes (2026-12-07)

History: §Routes (2026-12-09) has today's verdicts, stops and costs; this section stays as that
day's record (package selection below still applies).

Libraries at the lock versions (`deps/package-lock.json`): pptxgenjs 4.0.1, pdf-lib 1.17.1 (+
`@pdf-lib/fontkit` 1.1.1), docx 9.15.3, exceljs 4.4.0, pdfkit 0.17.2 (the host's dev dependency;
npm latest is 0.21.0: route `pdfkit-latest`). Eight more packages — selection rule: per niche the
most-downloaded package on npm, week 2026-11-29..12-05 (`api.npmjs.org/downloads`), readers first,
latest version; an ES-module-only package skipped (`pdfjs-dist` 66.9 M, `unpdf` 14.5 M: the ESM row
covers them, measured by `../isolate-pdf-text-probe`):

| niche | package (weekly) | version |
|---|---|---|
| docx → text/HTML | mammoth (18.2 M) | 1.13.1 |
| xlsx read/write | xlsx, SheetJS (14.8 M; npm's last publish) | 0.18.5 |
| PDF → text | pdf-parse (13.5 M) | 2.4.5 |
| zip (OOXML is zip) | jszip (78.8 M) | 3.10.2 |
| PDF generator | jspdf (22.6 M) | 4.2.1 |
| PDF from a document definition | pdfmake (5.6 M) | 0.3.16 |
| docx template | docxtemplater (1.9 M) with its zip pizzip (3.1 M) | 3.71.1 / 3.3.0 |

Columns: guest `exec` wall ms / Node ms (process start included); smallest `memoryLimitMb` of the
route / of the empty file on the same state; Node max RSS MiB; files compared.

| route | covers | result | ms guest / Node | min MiB route / state | Node RSS | files |
|---|---|---|---|---|---|---|
| `pptx.cjs` pptxgenjs@4.0.1 | canonical: text, shape, table, bar chart, PNG data, `writeFile` | = Node | 632 / 110 | 33 / 29 | 68 | 1 |
| `pptx-bundle.cjs` pptxgenjs@4.0.1 | canonical over `dist/pptxgen.bundle.js` (browser bundle) | = Node | 1440 / 170 | 33 / 29 | 76 | 1 |
| `pptx-charts.cjs` pptxgenjs@4.0.1 | 9 chart types + combo with secondary axes, labels, colors (Math.random seeded) | = Node | 517 / 100 | 33 / 29 | 75 | 1 |
| `pptx-esm.mjs` pptxgenjs@4.0.1 | canonical as `.mjs` | stop D1 | 146 / 80 | — / 29 | 70 | 1 |
| `pptx-handled.cjs` pptxgenjs@4.0.1 | canonical + `unhandledRejection` listener (2026-11-24 route) | = Node | 690 / 70 | 33 / 29 | 68 | 1 |
| `pptx-images.cjs` pptxgenjs@4.0.1 | images: base64 PNG/JPEG data, by `path` (PNG alpha, JPEG), contain/cover/crop, rounding, link | = Node | 564 / 70 | 33 / 29 | 68 | 1 |
| `pptx-masters.cjs` pptxgenjs@4.0.1 | custom layout, slide master (background by path, placeholder, slide number), notes, sections, hidden, RTL | = Node (ids normalized) | 516 / 90 | 33 / 29 | 66 | 1 |
| `pptx-notnode.cjs` pptxgenjs@4.0.1 | canonical, `process.release.name` patched (2026-11-24 route) | = Node | 488 / 70 | 33 / 29 | 63 | 1 |
| `pptx-outputs.cjs` pptxgenjs@4.0.1 | every `write({outputType})` incl. default/`blob`/`STREAM`, `stream()`, `writeFile({compression})` | = Node | 692 / 120 | 33 / 29 | 79 | 10 |
| `pptx-richtext.cjs` pptxgenjs@4.0.1 | runs, bullets, hyperlinks, fonts, shadow, vertical, fit, shapes with text | = Node | 815 / 60 | 33 / 29 | 67 | 1 |
| `pptx-tables.cjs` pptxgenjs@4.0.1 | colspan/rowspan, borders, fills, `colW`, `autoPage` over 60 rows | = Node | 565 / 100 | 33 / 29 | 68 | 1 |
| `pptx-write.cjs` pptxgenjs@4.0.1 | canonical, `write({outputType:"nodebuffer"})` | = Node | 461 / 90 | 33 / 29 | 69 | 1 |
| `pdf.cjs` pdf-lib@1.17.1 | canonical: standard font, text, rectangle, PNG, metadata | = Node | 785 / 120 | 60 / 55 | 66 | 1 |
| `pdf-esm.mjs` pdf-lib@1.17.1 | canonical as `.mjs` | stop D1 | 570 / 110 | — / 55 | 68 | 1 |
| `pdf-fonts.cjs` pdf-lib@1.17.1 | 14 standard fonts, Roboto TTF via fontkit (subset, full), widths, WinAnsi refusal | = Node | 1114 / 310 | 79 / 63 | 106 | 1 |
| `pdf-forms.cjs` pdf-lib@1.17.1 | load a form, fill text/checkbox/dropdown, `updateFieldAppearances`, flatten; create radio/option list | = Node (fixed by PR #619, re-run; main run: stop U1) | 789 / 130 | 60 / 55 | 73 | 2 |
| `pdf-forms-save.cjs` pdf-lib@1.17.1 | load a form, `setText`, `check()`, `save()` | = Node (fixed by PR #619, re-run; main run: stop U1) | 702 / 120 | 60 / 55 | 66 | 1 |
| `pdf-images.cjs` pdf-lib@1.17.1 | `embedPng` (RGB, alpha), `embedJpg`, opacity, rotation, lines, ellipse, SVG path | = Node | 721 / 110 | 60 / 55 | 65 | 1 |
| `pdf-jpg-pooled.cjs` pdf-lib@1.17.1 | `embedJpg(fs.readFileSync(f))` of a small JPEG read after another small file | **silent** S1 | 1032 / 100 | — / 55 | 62 | 1 |
| `pdf-modify.cjs` pdf-lib@1.17.1 | load, draw on a page, insert/remove/rotate, `copyPages` merge, `embedPage`, attachment, metadata, no object streams, `saveAsBase64` | = Node | 751 / 150 | 60 / 55 | 71 | 2 |
| `docx.cjs` docx@9.15.3 | canonical: heading, runs, table, PNG | = Node | 756 / 120 | 62 / 57 | 70 | 1 |
| `docx-esm.mjs` docx@9.15.3 | canonical as `.mjs` | stop D1 | 371 / 80 | — / 57 | 72 | 1 |
| `docx-images.cjs` docx@9.15.3 | `ImageRun` from `fs.readFileSync` (PNG, alpha PNG, JPEG), floating, alt text | = Node | 858 / 90 | 62 / 57 | 71 | 1 |
| `docx-layout.cjs` docx@9.15.3 | tables (spans, widths, shading), header/footer page numbers, numbering, TOC, hyperlinks, bookmark, footnote, landscape section, styles | = Node (ids normalized) | 1188 / 120 | 65 / 57 | 70 | 1 |
| `docx-packer.cjs` docx@9.15.3 | every `Packer.*`: toBuffer (+prettify), toBase64String, toString, toArrayBuffer, toBlob, pack, toStream→`fs.createWriteStream` | = Node | 1032 / 230 | 65 / 57 | 79 | 8 |
| `docx-patch.cjs` docx@9.15.3 | `patchDocument` of a docx read from disk: text, paragraphs, image, table | = Node | 908 / 110 | 65 / 57 | 73 | 2 |
| `xlsx.cjs` exceljs@4.4.0 | canonical: columns, rows, formula, date, PNG, `writeFile` | = Node | 1517 / 220 | 105 / 95 | 85 | 1 |
| `xlsx-browser.cjs` exceljs@4.4.0 | canonical over `dist/exceljs.min.js` | stop D5 | 2060 / 110 | — / 95 | 71 | 1 |
| `xlsx-csv.cjs` exceljs@4.4.0 | `csv.writeFile` with options (`;`, quoting, BOM, dateFormat), `writeBuffer`, `readFile` with parser options, `read(fs.createReadStream)` | = Node | 1811 / 240 | 105 / 95 | 80 | 2 |
| `xlsx-esm.mjs` exceljs@4.4.0 | canonical as `.mjs` | stop D1 | 896 / 260 | — / 95 | 84 | 1 |
| `xlsx-features.cjs` exceljs@4.4.0 | styles, number formats, merges, rich text, validation, conditional formats, shared/array formulas, defined name, autofilter, freeze, notes, table, page setup | = Node (ids normalized) | 1550 / 220 | 105 / 95 | 85 | 1 |
| `xlsx-images.cjs` exceljs@4.4.0 | `addImage` by filename (PNG, JPEG) and buffer, tl/ext anchor, image link, background | = Node | 1740 / 240 | 105 / 95 | 86 | 1 |
| `xlsx-load.cjs` exceljs@4.4.0 | `xlsx.load(bytes)`, values back, modify, `writeFile`, `readFile` | = Node | 1688 / 280 | 105 / 95 | 84 | 1 |
| `xlsx-protect.cjs` exceljs@4.4.0 | `worksheet.protect(password)` | fixed by PR #612, re-run: `silent` on the random salt only — `sheet1.xml` `hashValue`/`saltValue`, which two Node runs differ in too (`selfDiffers`); Node recomputes the guest's hash in `library-exceljs.test.ts` (main run: stop D4) | 1446 / 240 (re-run) | — / 95 | 85 | 1 |
| `xlsx-stream-read.cjs` exceljs@4.4.0 | `stream.xlsx.WorkbookReader` (`for await` sheets and rows) | = Node | 1550 / 300 | 105 / 95 | 80 | 0 |
| `xlsx-stream-write.cjs` exceljs@4.4.0 | `stream.xlsx.WorkbookWriter` to a file, 100 000 rows × 6 | = Node | 5992 / 2450 | 115 / 95 | 188 | 1 |
| `xlsx-workbook.cjs` exceljs@4.4.0 | canonical over `exceljs/lib/doc/workbook` (2026-11-24 route) | = Node | 1233 / 120 | 99 / 95 | 70 | 1 |
| `xlsx-workbook-file.cjs` exceljs@4.4.0 | same, `writeFile` | = Node | 1341 / 140 | 99 / 95 | 72 | 1 |
| `pdfkit.cjs` pdfkit@0.17.2 | README way: `pipe(fs.createWriteStream)`, bundled AFM fonts (incl. Symbol, ZapfDingbats), text options, vector graphics, gradient, opacity | = Node | 792 / 140 | 52 / 44 | 77 | 1 |
| `pdfkit-annotations.cjs` pdfkit@0.17.2 | links, note, highlight, nested outline, named destination, `goTo`, lists, columns, buffered pages | = Node | 998 / 110 | 52 / 44 | 74 | 1 |
| `pdfkit-esm.mjs` pdfkit@0.17.2 | core as `.mjs` | stop D1 | 326 / 110 | — / 44 | 77 | 1 |
| `pdfkit-images.cjs` pdfkit@0.17.2 | PNG, alpha PNG (zlib inflate for SMask), JPEG, by path and buffer, fit/cover/scale, `openImage` | = Node | 727 / 110 | 52 / 44 | 73 | 1 |
| `pdfkit-latest.cjs` pdfkit@0.21.0 | core on pdfkit 0.21.0 (npm latest; pdfmake's copy, by path) | stop D2 | 516 / 90 | — / 55 | 68 | 1 |
| `pdfkit-ttf.cjs` pdfkit@0.17.2 | `registerFont` TTF by path and by buffer, Unicode, kerning, `compress:false`, chunks from `data` events | = Node | 1006 / 130 | 59 / 44 | 78 | 1 |
| `docxtpl.cjs` docxtemplater@3.71.1 | PizZip + Docxtemplater: tags and a loop rendered, `generate({type:"nodebuffer"})` | = Node | 707 / 100 | 24 / 20 | 68 | 1 |
| `jspdf.cjs` jspdf@4.2.1 | text, fonts, shapes, PNG/JPEG, TTF via VFS, link, `output("arraybuffer")`, `save()` to a file | = Node | 1418 / 90 | 103 / 96 | 70 | 2 |
| `jszip-roundtrip.cjs` jszip@3.10.2 | build (folders, DEFLATE level, STORE), `generateAsync`, `generateNodeStream`→file, edit a docx part, load back | = Node | 312 / 100 | 15 / 15 | 61 | 3 |
| `mammoth-read.cjs` mammoth@1.13.1 | `extractRawText({path})`, `convertToHtml({buffer})` with a style map | = Node | 573 / 160 | 24 / 20 | 70 | 1 |
| `pdfmake.cjs` pdfmake@0.3.16 | README way: Roboto from the package, styles, columns, table, lists, image by path, QR, canvas, `write(out)` | stop D2 | 528 / 270 | — / 55 | 88 | 1 |
| `pdfparse-read.cjs` pdf-parse@2.4.5 | `new PDFParse({data})`, `getText()`, `getInfo()` | stop D3 | 1721 / 400 | — / 182 | 94 | 0 |
| `sheetjs-read.cjs` xlsx@0.18.5 | `readFile` (dates, formulas), `sheet_to_json`/`_formulae`/`_csv`, merges | = Node | 586 / 130 | 54 / 37 | 79 | 1 |
| `sheetjs-write.cjs` xlsx@0.18.5 | `writeFile` xlsx from AOA/JSON with a formula; `write` xls, ods, csv | = Node | 625 / 140 | 54 / 37 | 80 | 4 |

Totals: 52 routes (5 `diag*` files apart) — 41 `= Node`, 1 silent, 0 hang, 10 loud stops (all
declared). Main run: 39 `= Node`, 12 loud (2 undeclared: U1, fixed by PR #619 since, its two routes
re-run; D4 fixed by PR #612 since, its route re-run: row). Every `= Node` route's main output passes `verify` on both sides (`xlsx-stream-read` writes no
file: stdout only). Comparison tightened after the main run (PR #617 cross-review: `diff-ids` had
numbered ids per part, so a reference broken across parts compared equal; CRCs of secondary ZIPs
and of nested packages were not checked; `equal` did not require step 7): the routes that change
could reach — `docx-layout`, `pptx-masters`, `xlsx-features`, `xlsx-stream-read`; the five writing
more than one ZIP (`pptx-outputs`, `docx-packer`, `docx-patch`, `jszip-roundtrip`,
`sheetjs-write`); the six whose pptx nests chart xlsx (`pptx`, `pptx-bundle`, `pptx-charts`,
`pptx-handled`, `pptx-notnode`, `pptx-write`) — re-run on the fixed probe: all `equal`; every
other `= Node` route writes at most one ZIP, its main output, which its reader read with CRCs
checked in the main run. The table keeps the main run's numbers. Noise
the comparison had to separate (Node differs from Node): docx's random `rId…` relationship ids
(`docx-layout`), pptxgenjs section GUIDs (`pptx-masters`, `Math.random`, `pptxgen.cjs.js:665`),
exceljs conditional-format `x14:id` GUIDs (`xlsx-features`) — equal with ids normalized; pptxgenjs
colors a chart series past `chartColors` with `Math.random` — seeded in `pptx-charts`. Since
2026-11-24 `pptx-bundle` (browser bundle) and the exceljs main entry routes went from stops to
`= Node`.

### Stops, by weight

**Silent**

- **S1** `pdf-jpg-pooled` — Repro (no library): `const a = fs.readFileSync('small1'), b =
  fs.readFileSync('small2'); console.log(a.byteOffset, b.byteOffset, b.buffer.byteLength)` (files
  168 and 178 bytes): Node `0 168 8192`, guest `0 0 178`. Through pdf-lib `embedJpg`, which reads
  `new DataView(bytes.buffer)` from offset 0 (`JpegEmbedder.js:41-43`): Node refuses the image
  (`SOI not found in JPEG`) and writes a PDF without it, the guest embeds it; exit 0 both. Real
  program: an app reading a small logo, then a small JPEG, into pdf-lib — a pdf-lib bug Node exposes
  and rifty hides; JPEGs over 4 KiB are their own allocation in Node too (`pdf-images` = Node).
  Cause: rifty's Buffer has no pool, and `readFileSync` returns `Buffer.from(Uint8Array)` of the
  read bytes (`fs.ts` `decodeResult`), its own allocation; Node's draws from the pool. Owner
  (widened to `from(view)` and `readFileSync`): `runtime-js/buffer-alloc-unsafe-pool`; compat
  `buffer.md` rows `Buffer.poolSize`, `Buffer.from(…)` (updated). Fixed by PR #736 (pool as Node; item
  deleted): the route is `= Node`.

**Hang / false success**: none.

**Undeclared loud** — U1, fixed by PR #619 after the main run

- **U1** `pdf-forms`, `pdf-forms-save` — main run (`5dbf7d077`): stop. Repro
  (`gen/diag-function-identity.cjs`): `a.js` `module.exports = [Function];`, `main.js`
  `console.log(require('./a')[0] === Function)`: Node `true`, guest `false`; pdf-lib 1.17.1 asserts
  appearance providers with `[Function]` across modules (`PDFTextField.js:709` → `validators.js:102`):
  `TypeError: Right-hand side of 'instanceof' is not an object` on every form fill that saves. Cause:
  each CJS module's `Function` was its own import-routing proxy (ADR-0171). PR #619 made one
  `Function` per realm across modules (ADR-0171 §Corrections 2026-12-07). Re-run after merging main
  `7b59d368b` (`results-routes.json`, states 16–17, `results[].note`): `pdf-forms`, `pdf-forms-save`
  `= Node`; `diag-function-identity` differs from Node only in `read globalThis.Function`
  (`NotImplementedError('module-loader.cjs-global-function-assignment')`, Node `true`) — the declared
  ceiling, owner `runtime-js/function-host-constructor-identity` (with
  `runtime-js/function-constructor-passed-import-base` and `runtime-js/function-routed-construct-new-target`
  for #619's other declared ceilings; compat `modules.md` §Known limitations).

**Declared loud**

- **D1** the five canonical programs as `.mjs` (`pptx-esm`, `docx-esm`, `xlsx-esm`, `pdf-esm`,
  `pdfkit-esm`) — `NotImplementedError('isolate-host.esm')` at the entry. Repro: any `.mjs` file.
  Compat `isolate-host.md` row "ES modules" (❌); done 2026-12-07 (ADR-0557).
- **D2** `pdfkit-latest`, `pdfmake` — `require('pdfkit')` of pdfkit 0.21.0 requires fontkit 3.0.0
  (`"type": "module"`): `ERR_REQUIRE_ESM`; Node 24 loads it (`require(esm)`). Repro: `require` of a
  package with `"type": "module"`. Compat `isolate-host.md` row "`require()` of an ES module" (⚠️,
  the declared `--no-require-module` deviation); done 2026-12-07 (ADR-0557). pdfkit 0.17.2 (fontkit 2, CommonJS) is `= Node` on every route.
- **D3** `pdfparse-read` — pdf-parse 2.4.5's CommonJS entry (pdf.js 5.4.296 inside) reads the
  global `URLSearchParams` at load: `NotImplementedError('isolate-host.URLSearchParams')`. Repro:
  `new URLSearchParams('a=1')`. Compat `isolate-host.md` ceiling row (`URL`, `URLSearchParams`, …);
  owner `runtime-js/isolate-guest-url` (consumer added). Same as `../isolate-pdf-text-probe`.
  2026-12-07, with the guest's Node `URL` (ADR-0590, PR `t3/isolate-guest-url`, re-run of this route
  alone): passes `URLSearchParams`, stops at load with `ReferenceError: DOMMatrix is not defined`
  (`dist/pdf-parse/cjs/index.cjs:1:191957`) after pdf.js warns `Cannot access the require function:
  "TypeError: process.getBuiltinModule is not a function"`: its way to `@napi-rs/canvas` (Node's
  `DOMMatrix`). Owners: `runtime-js/process-get-builtin-module` (RED parity row
  `process-getBuiltinModule-createRequire`, isolate-host `corpus.ts`), then the native package itself
  (0.1.80 ships no wasm32-wasi build: native modules are not a goal, `distribution/isolate-host-pdf-text-extraction`).
- **D4** `xlsx-protect` — `crypto.createHash('sha512')` absent (`diag-repro`): `Hash algorithm
  'sha512' not supported!`. Owner `runtime-js/crypto-sync-subset-expansion`; fixed by PR #612 (row above).
- **D5** `xlsx-browser` — exceljs's browser bundle needs `crypto.subtle` at `require`. Compat
  ceiling row; unchanged since 2026-11-24.

### Costs

- Wall time: guest `exec` 0.15–2.1 s per route against Node's 0.06–0.40 s (process start
  included; `xlsx-stream-write` apart, below); much of the guest's time is the state's restore — the empty file on the same state
  takes 0.11–1.5 s (`states[].noopExecMs`), 43 ms median on an empty sandbox.
- `memoryLimitMb`: set by the state, not the route — each `= Node` route fits within 0–20 MiB of
  its state's empty file (exceljs closure, 35 MiB of files: 95 empty, 99–115 routes; pptxgenjs 7 MiB:
  29 / 33; jszip 2 MiB: 15 / 15). Only jszip reaches the `exec` floor's order (12); none the
  `runCode` floor (10). pdf-parse's closure (`pdfjs-dist` + `@napi-rs/canvas`'s native binary, 85
  MiB) needs 182 for an empty file.
- Streaming writer, 100 000 rows × 6 columns (`xlsx-stream-write`, = Node, 4.2 MB xlsx): guest
  6.0 s vs Node 2.5 s; `memoryLimitMb` 115 (state 95) vs Node max RSS 188 MiB.
- States: 14 distinct closures in the main run (`diag-function-identity` and `pdfkit-latest`
  re-run alone after it, same commit and tree; the U1 routes again after merging main for PR #619:
  `states[].note`), 1.8–85 MiB of files (gzip 0.5–26.7 MiB), `snapshotFs` 3–167 ms.

### Ranked: stops whose fix makes the most real programs equal to Node

1. **ES modules in the guest, `require(esm)` included** (D1 + D2; done 2026-12-07, ADR-0557). Programs: every agent program written as `.mjs` /
   `"type": "module"` / top-level `await` — the five libraries' canonical programs stop at line 1 —
   and every CommonJS program on pdfkit 0.21.0 (`npm i pdfkit` today; 20.9 M weekly) or pdfmake 0.3
   (5.6 M), through fontkit 3. Widest reach: the module format, not a library feature.
2. **`URL`/`URLSearchParams` globals** (D3; `runtime-js/isolate-guest-url`). Programs: pdf-parse 2
   (13.5 M weekly), the pdf.js-based text extractors, and the prerequisite of 1.

Ranked second in the main run, fixed since: U1 (`Function` across CommonJS modules; pdf-lib
form fill, 37.5 M weekly), by PR #619 — its routes re-run `= Node` (above). Not ranked: D4 (fixed by PR #612), D5 (a browser bundle Node users do not pick), S1 (fixed by the Buffer pool as Node).

### Not verified (2026-12-07)

- Browser hosts (S1 by source only; U1's fix has its own host rows, `modules.md`); `--deps-artifact` and the python readers not re-run;
  a consumer-side state build (template) for these closures.
- pdf-lib encryption: 1.17.1 has none (`PDFDocument.load` of an encrypted file refuses without
  `ignoreEncryption`); not run.
- Visual rendering of the outputs (only part text, bytes and readers compared).

## Result (2026-11-24, canonical generators)

Requirement: server-sandbox requirements 2026-11-24 §6 and «Порядок» item 2 (external doc,
`rifty-requirements/2026-11-24-server-sandbox-requirements.md`). Load average 7–30 on 12 cores
(other work on the machine). Rows below are that day's; §Routes has today's state.

Generators are agent-style canonical code (`gen/<kind>.cjs`); `-<variant>` files are
consumer-side routes past a stop, no rifty change.

| library | version (lock) | canonical generator | stops at | consumer-side route (measured) |
|---|---|---|---|---|
| pdf-lib | 1.17.1 | ✅ valid PDF, = node's (masked) | — | — |
| docx | 9.15.3 | ✅ valid docx, = node's (masked) | — | — (`Packer.toBlob` ❌ Blob) |
| pptxgenjs | 4.0.1 | ❌ exit 1 (`writeFile`; `write()` too: `pptx-write`) | `import('node:https')` → `NotImplementedError('isolate-host.https')`, unhandled | ✅ `pptx-handled`: an `unhandledRejection` listener drops those rejections (one per slide); ✅ `pptx-notnode`: `process.release.name` ≠ `'node'` + `write({outputType:'nodebuffer'})` + `fs.writeFileSync`. Image by `path` still fails on the `pptx-handled` route (pass `data:`; not run on `pptx-notnode`). ❌ `pptx-bundle` (browser bundle): `navigator.userAgent`; after PR #436 (2026-11-24): `NotImplementedError: isolate-host.https` at `write()` (the bundle's own `require('https')`, row #2) |
| exceljs | 4.4.0 | ❌ exit 1 at `require('exceljs')` | `node:zlib` → `NotImplementedError('isolate-host.zlib')` | ✅ `xlsx-workbook` / `xlsx-workbook-file`: `require('exceljs/lib/doc/workbook')` + `xlsx.writeBuffer()` / `xlsx.writeFile()`, both verified as files. ✅ read back with `xlsx.load(fs.readFileSync(f))` of a `writeFile` output (one cell checked, `diag-outputs`). ❌ on that route: `csv.writeBuffer` (#5), `xlsx.read(fs.createReadStream)`, `xlsx.readFile`, `csv.read` (#6, #7), `worksheet.protect` (#9; fixed 2026-12-07). ❌ `xlsx-browser` (`dist/exceljs.min.js`): `navigator.userAgent`; after PR #436 (2026-11-24): `NotImplementedError: isolate-host.crypto.subtle` at `require` (`exceljs.min.js:22`, the bundled crypto-browserify pbkdf2 `default-encoding` module, declared ❌). Streaming `WorkbookWriter`/`WorkbookReader` not reachable (zlib) |

Every ✅ guest output passes the same checks as the oracle's and equals it (`vsNode.equal`);
python-pptx/python-docx/openpyxl read the ✅ OOXML outputs, guest and oracle
(`results-python-readers.txt`). No library is impossible in principle: each has a measured route
for writing today; two need code the agent would not write by itself, and exceljs cannot read a
workbook back through a stream.

### Missing in the guest (deduplicated)

"traced": the chain is in the trace of the named generator (`results-npm-ci.json`); "source": read
from the package source at the lock version, not traced.

| # | API | compat | called from (`node_modules`) | blocks |
|---|---|---|---|---|
| 1 | `node:zlib` at require | declared ❌ (`isolate-host.md:30`; its message: "needs web CompressionStream") | traced (`xlsx`): `exceljs/excel.js:13` → `lib/exceljs.nodejs.js:6` → `stream/xlsx/workbook-writer.js:2` → `archiver/index.js:80` → `archiver/lib/plugins/zip.js:8` → `zip-stream/index.js:10` → compress-commons → `crc32-stream/lib/deflate-crc32-stream.js:11`; source: also `exceljs.nodejs.js:7` → `workbook-reader.js:5` → `unzipper/lib/parse.js:2` | `require('exceljs')`, even when the write itself uses JSZip/pako; the streaming writer/reader for real |
| 2 | `node:https` at load | declared ❌ (`isolate-host.md:25` Network; host README "throw at require") | traced (`pptx`, `pptx-write`): `pptxgenjs/dist/pptxgen.cjs.js:4845`; source: `encodeSlideMediaRels` `:4842-4850` starts `loadNodeDeps()` per slide without awaiting or catching it, and awaits it for an image by `path` (`:4871-4872`) | `pptx.writeFile` and `write()` (measured); the listener route for a `path` image (measured). Node loads the module without network |
| 3 | `Blob` | declared ❌ (`:26`) | traced read: `jszip/lib/support.js:17` (detection in `try`, so `generateAsync({type:'blob'})` → `blob is not supported by this platform`); source: `docx/dist/index.cjs:23939` (`toBlob`) | `Packer.toBlob`, `pptx.write({outputType:'blob'})` only |
| 4 | `navigator.userAgent` | ✅ since 2026-11-24 (PR #436; was declared ❌ `navigator.*`) | traced read: `exceljs/dist/exceljs.min.js:10` (core-js `engine-user-agent`, per the guest's stack); pptxgenjs bundle evaluated via `new Function`, no frame | was the browser-bundle routes only; their next stops: `crypto.subtle` (xlsx-browser), `node:https` (pptx-bundle, #2) |
| 5 | `stream.Transform` subclass `_transform`/`_flush`, `Duplex` subclass `_write` | **undeclared** when measured (streams.md `Transform` was ✅); fixed by PR #433, 2026-11-24 — the probe's subclass and `csv.writeBuffer` lines equal Node's (the latter prints type and length only; bytes equal Node's in `packages/isolate-host/tests/library-exceljs.test.ts`, PR #438) | source: `@fast-csv/format/build/src/CsvFormatterStream.js:6-55` → `exceljs/lib/utils/stream-buf.js:239` | exceljs CSV write (chunks passed through unchanged; silent where a sink accepts them) — fixed, PR #433 |
| 6 | web `ReadableStream`, under rifty's own `fs.createReadStream` | **undeclared** (isolate-host.md row "`fs.createReadStream` reads" added) | guest stack: `new ReadableStream < MemoryVfs.openReadable < FileReadStream.start` (`diag-fsread`); source: exceljs `xlsx.js:244-253` (`read`), `csv/csv.js:32-43` | every fs read stream in the guest: exceljs `xlsx.read(stream)`, `readFile`, `csv.read` — fixed by unit 9-i (2026-12-01, PR #516) |
| 7 | `fs.ReadStream#close`/`WriteStream#close`, `ReadStream[Symbol.asyncIterator]` | **undeclared** (fs.md row now names them) | source: `exceljs/lib/xlsx/xlsx.js:56`, `:59` (its catch's `close()` masks #6), `:247` | `xlsx.readFile` — `runtime-js/fs-stream-close-method-missing` |
| 8 | `process.umask` | fixed (PR #432: reads 0, another mask loud) | source: `fstream/lib/writer.js:8` at load (unzipper → exceljs main) | was exceljs main's stop after #1; fstream's next stop is graceful-fs `fs$WriteStream.apply` — `runtime-js/fs-stream-class-call-shape` |
| 9 | `crypto.createHash('sha512')` / `getHashes()` | fixed 2026-12-07: sha384/sha512 cores, `protect` writes Node's protection (`library-exceljs.test.ts`); was declared (`runtime-js/crypto-sync-subset-expansion`) | traced load: `exceljs/lib/utils/encryptor.js:3`; source: `:27-30` checks `getHashes()` | `worksheet.protect(password)` |
| 10 | `require()` of a `"type": "module"` package | declared ❌ (`isolate-host.md` Sandbox row "ES modules" names `NotImplementedError('isolate-host.esm')`; the measured refusal was `TypeError: URLConstructor is not a constructor`; since 2026-11-24 Node's `ERR_REQUIRE_ESM`, as `node --no-require-module`, `isolate-host.md` row "`require()` of an ES module") | `nanoid` 6.0.2 (`diag`) | nothing measured: docx bundles its own copy |

Touched but harmless (a `try` or `typeof` around them): `CustomEvent` (bluebird
`debuggability.js:146`, traced), `Blob` detection (JSZip). `node:http`, `worker_threads`,
`child_process` throw at require too (declared ❌) but sit on no measured path.
`import('node:fs')` from CJS works.

For ROADMAP M14 E (guest Web API shim), what the evidence supports: no ceiling Web API breaks a
measured write route; reading a file through a stream needs `ReadableStream` (#6, rifty's own fs
path, not a library call); #1 needs `CompressionStream` or a zlib not built on it; #10 needs `URL`
(an isolate ESM loader, `docs/ROADMAP.md` M14 E). The paths behind the
first stops (exceljs's main entry past #1, its streaming writer/reader) are not measured. #5 is
the one silent wrong behavior.

### After `isolate-host-egress-modules-load` (2026-11-24)

Same probe, this branch (guest `http`/`https`/`net` load with Node's shape; network use a named
gap): `results-after-egress-modules.json`. pptxgenjs canonical `gen/pptx.cjs` and `pptx-write` ✅ exit 0, valid,
= node's (masked); rerun over this probe at `main` a994a6cf9 merged; the diag lines for `require('http')`, `require('https')`, `import('node:https')`
and "pptx image by path + writeFile" now equal node's. Row 2 above is closed; every other row is
unchanged. pptxgenjs's next stops (ad-hoc diag, same closure, vs node): `write()` with no
`outputType` → Blob (row 3: `blob is not supported by this platform`; node returns a `Blob`);
an image `path` starting `http` → `NotImplementedError('isolate-host.https.get')`, a rejection
`write()` hands back (node fetches it). `write` as base64/binarystring/uint8array/arraybuffer/
nodebuffer/STREAM, `stream()`, `writeFile({compression})`, SVG image and video by `path`, a
master + notes + hyperlink: equal to node.

### After the isolate ceiling modules, PR #438 (2026-11-24)

Same probe, that branch (guest `zlib`/`child_process`/`worker_threads` load with Node's shape;
compression, process and worker use a named gap), `xlsx` only: `require('exceljs')` passes row 1;
its next stop is `module-loader.cjs-global-function-assignment` at
`es-abstract/2025/IsDetachedBuffer.js:22` (`new global[k](…)`, `runtime-js/cjs-global-function-assignment`).
Past it (diagnostic patches of a copied `node_modules`, not a route): `require` of a `module-sync`
ESM entry, `generator-function`/`async-function` → `URLConstructor` (since 2026-11-24 their CommonJS entry, `isolate-host/tests/require-esm.test.ts`),
then row 8 (`process.umask`). With `origin/t3/process-umask` merged locally and both patched,
canonical `gen/xlsx.cjs` exits 0 and equals node's (`vsNode.equal`, 14 parts). The streaming
`WorkbookWriter#commit` stops at `isolate-host.zlib.DeflateRaw` (no engine). Chains with file and
line: those two backlog items.

## Measures (requirement 3 baseline, 2026-11-24)

From `results-npm-ci.json` unless named; `results-artifact.json` ran under heavier load.

| | value |
|---|---|
| `node_modules` (npm ci of `deps/`) | 209 lock packages, 8 001 files, 86.7 MB file bytes; 6 `.bin` links skipped (rifty FS has none) |
| smallest `maxFsBytes` the codec accepts (budget) | 99 458 048 (94.9 MiB); probe ran at 111 MiB |
| snapshot | 88.1 MB, gzip 19.7 MB (> the ~16 MB per-conversation budget alone); `snapshotFs` 77 ms (artifact run 105) |
| `createSandbox({ snapshot })` | 96 ms (artifact run 624, load spike) |
| warm `exec` of an empty file | 601 ms median of 5 (artifact run 719); empty sandbox 15–16 ms |
| `exec` of a generator | ✅ ones 0.83–0.99 s, failing ones up to 1.15 s (real node, process start included: 55–135 ms) |
| smallest `memoryLimitMb` (4 MiB bisection, one run) | 215 empty file; xlsx-workbook-file 209, pdf/pptx/xlsx-workbook 218, docx 222 — within one or two steps of the empty file: the state, not the library, sets it |
| `/node_modules` mount | `require()` from `/workspace` reaches a package at `/node_modules` (prints 42) |

## produceDependencySnapshot (requirements «Найдено дополнительно»)

Published `@riftydev/workbench@0.11.0` in plain Node 24 (`produce-artifact.mjs`): works,
10–12 s, 19.9 MB gzip (`frozen`), two runs byte-identical (`snapshotId` `sha256:4a9fa097…`;
`results-produce-artifact.txt`; the id follows the lock text, so it changed with the registry-host
rewrite). The repo's own `packages/workbench/dist` does not load in plain Node
(`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`, same file: it imports workspace packages as TS sources). The
artifact's `payload/node_modules` equals the npm ci tree except `.bin` entries (plain files, not
links) and no `.package-lock.json` — no shadow substitution for these four libraries — and the
probe over it gives the same outcomes (`results-artifact.json`). As a source of `node_modules`
for the probe: usable after host-side `tar -xz` (the guest has no zlib).

## Not verified (2026-11-24)

- Browser hosts: #5, #7, #8 measured in the isolate guest only (same `@riftydev/io` / runtime-js
  code by source); #6 is isolate-only by source (browsers have the global).
- Paths behind the first stops: exceljs's main entry past #1 and #8, its streaming
  writer/reader; `pptx.write()` and every other output type with no rejection listener except
  `nodebuffer` (`pptx-write`).
- Content of `Packer.toStream`, pptx `STREAM` and the other `diag-outputs` output types (sizes
  only); pptxgenjs/docx/exceljs images other than PNG data; docx `patchDocument`; custom fonts for
  pdf-lib (`@pdf-lib/fontkit` not installed).
- A consumer-side snapshot build (the probe used the internal `dist/codec.js`); Linux; the
  template-scale memory at low load; a repo-HEAD workbench in plain Node beyond the one attempt
  above.
