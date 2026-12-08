/**
 * pdf-lib 1.17.1 form fill in a sandbox: text field, checkbox, radio group, dropdown and option
 * list filled, saved (pdf-lib's default appearance update), and flattened; each run as
 * `node <gen> <out>` on both sides over the installed closure. Its field classes check a provider
 * against `[Function]` built in another module (`assertOrUndefined`), so this row needs one
 * `Function` across modules (`modules/function-identity-across-modules-*` parity). Output: the
 * PDF equal to Node's with its Flate streams inflated and the probe's stamps masked.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { closureFiles, inNode, inSandbox } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const closure = closureFiles('pdf-lib', realpathSync(join(here, '../node_modules/pdf-lib')));
const GEN = 'pdf-forms.cjs';

/** The isolate library probe's PDF view (`verify.cjs diff`): streams inflated, stamps masked. */
function pdfText(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('latin1')
    .replace(/stream\r?\n([\s\S]*?)endstream/g, (all, body: string) => {
      try {
        return `stream[${inflateSync(Buffer.from(body, 'latin1')).toString('latin1')}]`;
      } catch {
        return all;
      }
    })
    .replace(/D:\d{14}(?:Z(?:\d\d'\d\d'?)?|[+-]\d\d'\d\d'?)?/g, '<time>')
    .replace(/\/ID \[ ?<[0-9A-Fa-f]+> ?<[0-9A-Fa-f]+> ?\]/g, '/ID <id>')
    .replace(/\/Length \d+/g, '/Length <n>')
    .replace(/startxref\s+\d+/g, 'startxref <n>');
}

describe('pdf-lib 1.17.1 fills a form as Node does', () => {
  for (const out of ['out/filled.pdf', 'out/flat.pdf']) {
    it(out, { timeout: 180_000 }, async () => {
      const files = new Map(closure);
      files.set(GEN, readFileSync(join(here, 'fixtures/pdf-forms', GEN)));
      files.set('out/.keep', new Uint8Array());
      const oracle = inNode(files, GEN, out);
      expect(oracle, oracle.stderr).toMatchObject({ exitCode: 0, stderr: '' });
      expect(oracle.stdout).toContain('PDFTextField:name');
      const guest = await inSandbox(files, GEN, out);
      expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
        stdout: oracle.stdout,
        stderr: '',
        exitCode: 0,
      });
      const want = pdfText(oracle.file ?? new Uint8Array());
      // The filled text reaches the saved appearance stream (pdf-lib writes it as a hex string).
      expect(want).toContain(`<${Buffer.from('Ada Lovelace').toString('hex').toUpperCase()}> Tj`);
      expect(pdfText(guest.file ?? new Uint8Array())).toBe(want);
    });
  }
});
