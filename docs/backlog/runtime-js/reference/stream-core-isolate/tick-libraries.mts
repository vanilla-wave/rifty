// Do the goal's carrier programs and the office libraries observe rifty's tick order? Each program by
// live `node` and by live `node` with rifty's ticks (`docs/backlog/runtime-js/reference/next-tick-order/rifty-ticks.cjs`),
// three runs each: exit, stdout, stderr and the files written (OOXML by part, a zip by entry).
//   node tick-libraries.mts          (from the repository root)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const T = join(process.cwd(), 'packages/isolate-host/tests/');
const load = (f) => import(pathToFileURL(T + f).href);
const { CARRIER, workspace, programFile, entriesOf } = await load('streams-scenario.ts');
const { closureFiles } = await load('closure-files.ts');
const { ooxmlParts } = await load('ooxml-parts.ts');
const fixture = (f) => readFileSync(join(T, 'fixtures', f));

const items = CARRIER.map((p) => ({
  id: p.id,
  files: workspace(p),
  file: programFile(p),
  args: [],
}));
function add(id, lib, path, out, extra = {}) {
  const files = new Map(
    closureFiles(lib, realpathSync(join(process.cwd(), 'packages/isolate-host/node_modules', lib))),
  );
  files.set('main.cjs', fixture(path)).set('out/.keep', new Uint8Array());
  for (const [k, v] of Object.entries(extra)) files.set(k, v);
  items.push({ id, files, file: 'main.cjs', args: [out] });
}
const DOT =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
for (const f of readdirSync(join(T, 'fixtures/xlsx')))
  if (f.endsWith('.cjs')) add(`exceljs ${f}`, 'exceljs', `xlsx/${f}`, 'out/a.xlsx');
add('pptxgenjs', 'pptxgenjs', 'pptx/pptx.cjs', 'out/a.pptx');
add('pptxgenjs image', 'pptxgenjs', 'pptx/pptx-image-path.cjs', 'out/a.pptx', {
  'dot.png': Buffer.from(DOT, 'base64'),
});
add('pptxgenjs write()', 'pptxgenjs', 'web-api/pptx-write.cjs', 'out/a.pptx');
add('docx', 'docx', 'template/docx.cjs', 'out/a.docx');
add('docx toBlob', 'docx', 'web-api/docx-toblob.cjs', 'out/a.docx');
add('pdf-lib', 'pdf-lib', 'template/pdf.cjs', 'out/a.pdf');
add('pdfkit', 'pdfkit', 'zlib-scenario/4-pdfkit.js', 'out/b.pdf', {
  'lib.js': fixture('zlib-scenario/lib.js'),
  'inputs.js': fixture('zlib-scenario/inputs.js'),
  'image.js': fixture('zlib-scenario/image.js'),
});

async function written(dir, files) {
  const out = [];
  const walk = async (p) => {
    for (const name of readdirSync(p)) {
      const abs = join(p, name);
      const rel = relative(dir, abs);
      if (rel === 'node_modules' || files.has(rel)) continue;
      if (statSync(abs).isDirectory()) await walk(abs);
      else if (/\.(?:pptx|docx)$/.test(rel))
        out.push(
          `${rel} ${createHash('sha256')
            .update(JSON.stringify(await ooxmlParts(readFileSync(abs))))
            .digest('hex')}`,
        );
      // A pdf carries its creation time; pdfkit's program prints its streams' digests.
      else if (rel.endsWith('.pdf')) out.push(`${rel} written`);
      else out.push(...(await entriesOf(rel, readFileSync(abs))).map((e) => e.join(' ')));
    }
  };
  await walk(dir);
  return out.sort();
}
async function run(item, pre) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tick-')));
  for (const [k, v] of item.files) {
    mkdirSync(dirname(join(dir, k)), { recursive: true });
    writeFileSync(join(dir, k), v);
  }
  const r = spawnSync(process.execPath, [...pre, item.file, ...item.args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
    env: {},
  });
  return JSON.stringify({
    status: r.status,
    stdout: r.stdout.replaceAll(dir, ''),
    stderr: r.stderr.replaceAll(dir, '').replace(/\(node:\d+\)/g, ''),
    files: await written(dir, item.files),
  });
}
for (const item of items) {
  const plain = [];
  const ticks = [];
  for (let i = 0; i < 3; i++) {
    plain.push(await run(item, []));
    ticks.push(
      await run(item, [
        '--require',
        join(process.cwd(), 'docs/backlog/runtime-js/reference/next-tick-order/rifty-ticks.cjs'),
      ]),
    );
  }
  const { status, files } = JSON.parse(plain[0]);
  console.log(
    `${item.id.padEnd(34)} exit ${status} files ${files.length} node variants ${new Set(plain).size} equal ${ticks.every((t) => plain.includes(t))}`,
  );
}
