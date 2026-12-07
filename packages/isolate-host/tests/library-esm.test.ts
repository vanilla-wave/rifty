/**
 * ES module files and `require(esm)` with real packages (backlog `runtime-js/isolate-esm-files`):
 * the library probe's canonical programs as `.mjs` (`fixtures/esm/*-esm.mjs`, byte for byte the
 * probe's `gen/`), `require('pdfkit')` of pdfkit 0.21.0 (fontkit 3, `"type": "module"`, loaded by
 * `require(esm)`) and pdfmake 0.3.16, and the goal's scenario on nanoid 5 (ESM only). Each runs as
 * `node <file> <out>` in a sandbox and in live Node over the same files; output compared as the
 * other library tests do (OOXML by part, PDF bytes with dates and `/ID` masked).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ooxmlParts } from './ooxml-parts.ts';
import { closureFiles, inNode, inSandbox, inSandboxWritten } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = (name: string): string => realpathSync(join(here, '../node_modules', name));
const fixture = (name: string): Uint8Array => readFileSync(join(here, 'fixtures/esm', name));
// The probe's 1×1 PNG.
const DOT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

/** A PDF as latin1 text, creation dates and the random `/ID` masked in place (offsets kept). */
function pdfText(bytes: Uint8Array | undefined): string {
  return Buffer.from(bytes ?? new Uint8Array())
    .toString('latin1')
    .replace(/D:\d{14}(?:Z(?:\d\d'\d\d'?)?|[+-]\d\d'\d\d'?)?/g, (m) => 'T'.repeat(m.length))
    .replace(/<[0-9A-Fa-f]{32}>/g, (m) => `<${'0'.repeat(m.length - 2)}>`);
}

const ooxml = async (bytes: Uint8Array | undefined): Promise<Record<string, string>> =>
  ooxmlParts(bytes ?? new Uint8Array());

const CASES = [
  { gen: 'pptx-esm.mjs', lib: 'pptxgenjs', out: 'out/deck.pptx', parts: ooxml },
  { gen: 'docx-esm.mjs', lib: 'docx', out: 'out/doc.docx', parts: ooxml },
  { gen: 'xlsx-esm.mjs', lib: 'exceljs', out: 'out/book.xlsx', parts: ooxml },
  { gen: 'pdf-esm.mjs', lib: 'pdf-lib', out: 'out/doc.pdf', parts: pdfText },
  { gen: 'pdfkit-esm.mjs', lib: 'pdfkit', out: 'out/doc.pdf', parts: pdfText },
  // `npm i pdfkit` today: 0.21.0, pdfmake's dependency, at the tree's root.
  { gen: 'pdfkit-latest.cjs', lib: 'pdfmake', out: 'out/doc.pdf', parts: pdfText },
  { gen: 'pdfmake.cjs', lib: 'pdfmake', out: 'out/doc.pdf', parts: pdfText },
] as const;

describe('office libraries as ES modules and through require(esm) write Node’s documents', () => {
  it('pdfkit at the pdfmake tree’s root is 0.21.0 on fontkit 3 ("type": "module")', () => {
    const files = closureFiles('pdfmake', pkg('pdfmake'));
    const manifest = (path: string): { version: string; type?: string } =>
      JSON.parse(new TextDecoder().decode(files.get(path)));
    expect(manifest('node_modules/pdfkit/package.json').version).toBe('0.21.0');
    expect(manifest('node_modules/fontkit/package.json')).toMatchObject({
      version: '3.0.0',
      type: 'module',
    });
  });

  for (const { gen, lib, out, parts } of CASES) {
    it(`${gen} (${lib})`, { timeout: 180_000 }, async () => {
      const files = new Map(closureFiles(lib, pkg(lib)));
      files.set(gen, fixture(gen));
      files.set('fixtures/img.png', DOT_PNG);
      files.set('out/.keep', new Uint8Array());
      const oracle = inNode(files, gen, out);
      expect(oracle.exitCode, oracle.stderr).toBe(0);
      expect(oracle.stdout).toBe(`wrote ${out}\n`);
      const guest = await inSandbox(files, gen, out);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: oracle.stderr,
        exitCode: 0,
      });
      expect(await parts(guest.file)).toEqual(await parts(oracle.file));
    });
  }
});

/** The goal's scenario (`epics/isolate-guest-modern-code`): `.mjs` entry, an ESM-only package, a CommonJS module, file URLs. */
const SCENARIO: Readonly<Record<string, string>> = {
  'main.mjs': `import { nanoid, customAlphabet } from 'nanoid';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import report from './report.cjs';
import { title } from './report.cjs';
const outDir = new URL('./out/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const id = nanoid();
const short = customAlphabet('ab', 8)();
const file = fileURLToPath(new URL('report.txt', outDir));
writeFileSync(file, report.render({ idLength: id.length, idOk: /^[\\w-]{21}$/.test(id), short: /^[ab]{8}$/.test(short) }));
console.log(title, file, readFileSync(file, 'utf8'));
const fromCjs = await import('./ids.cjs');
console.log(await fromCjs.default);
`,
  'report.cjs': `exports.title = 'Report';
exports.render = (facts) => Object.entries(facts).map(([k, v]) => k + '=' + v).join('\\n') + '\\n';
`,
  'ids.cjs': `const { nanoid } = require('nanoid');
module.exports = import('nanoid').then((ns) => [nanoid(5).length, ns.nanoid === nanoid, typeof ns.urlAlphabet].join(' '));
`,
};

describe('goal scenario: an .mjs entry importing an ESM-only package (nanoid 5) and a CommonJS module', () => {
  it(
    'stdout, stderr, exit code and the written file are Node’s',
    { timeout: 120_000 },
    async () => {
      const files = new Map(closureFiles('nanoid', pkg('nanoid')));
      for (const [path, text] of Object.entries(SCENARIO))
        files.set(path, new TextEncoder().encode(text));
      const oracle = inNode(files, 'main.mjs', '');
      const report = 'idLength=21\nidOk=true\nshort=true\n';
      expect(oracle).toMatchObject({
        exitCode: 0,
        stderr: '',
        stdout: expect.stringMatching(
          /^Report \/.*\/out\/report\.txt idLength=21\nidOk=true\nshort=true\n\n5 true string\n$/,
        ),
      });
      const guest = await inSandboxWritten(
        files,
        'main.mjs',
        (p) => p === 'out' || p.startsWith('out/'),
      );
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: `Report /workspace/out/report.txt ${report}\n5 true string\n`,
        stderr: '',
        exitCode: 0,
      });
      expect(new TextDecoder().decode(guest.written.get('out/report.txt'))).toBe(report);
    },
  );
});
