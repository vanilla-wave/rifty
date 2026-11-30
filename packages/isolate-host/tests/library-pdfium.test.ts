/**
 * @hyzyla/pdfium 3.0.0 in a sandbox: its README code (`await PDFiumLibrary.init()`, an async
 * `WebAssembly.instantiate` of its 5.3 MB pdfium.wasm with nothing else pending) prints the text
 * of each PDF as `node` does (ADR-0529 hold in the isolate guest). Fixtures: the probe's PDFs
 * (`docs/backlog/distribution/reference/isolate-pdf-text-probe`, pdf-lib/PDFKit, embedded fonts).
 */
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { closureFiles, inNode, inSandbox } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, 'fixtures/pdf');
const PDFS = readdirSync(fixtures).filter((f) => f.endsWith('.pdf'));
const files = closureFiles(
  '@hyzyla/pdfium',
  realpathSync(join(here, '../node_modules/@hyzyla/pdfium')),
).set('pdfium-text.cjs', readFileSync(join(fixtures, 'pdfium-text.cjs')));
for (const pdf of PDFS) files.set(`pdfs/${pdf}`, readFileSync(join(fixtures, pdf)));

describe('@hyzyla/pdfium 3.0.0 README code prints the text node prints', () => {
  it('four PDFs present', () => expect(PDFS).toHaveLength(4));
  for (const pdf of PDFS) {
    it(pdf, { timeout: 120_000 }, async () => {
      const oracle = inNode(files, 'pdfium-text.cjs', `pdfs/${pdf}`);
      expect(oracle).toMatchObject({ exitCode: 0, stderr: '' });
      expect(JSON.parse(oracle.stdout).pages.join('').length).toBeGreaterThan(0);
      const guest = await inSandbox(files, 'pdfium-text.cjs', `pdfs/${pdf}`);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
    });
  }
});
