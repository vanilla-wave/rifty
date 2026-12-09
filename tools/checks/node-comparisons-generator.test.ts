/**
 * `generate-node-comparisons.mjs` (ADR-0596): the vendored text is live Node v24.16.0's; esbuild
 * gets it whole (byte for byte) or as upstream statements; the committed output is the pinned
 * print (drift check), and a changed source or a hand-edited output reds it.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PINS,
  PRELUDE,
  VENDOR,
  WHOLE,
  generate,
} from '../publishing/generate-node-comparisons.mjs';
import { acorn } from '../publishing/node-module-set.mjs';

type Statement = { start: number; end: number };
const statements = (text: string): string[] =>
  (
    acorn.parse(text, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: true,
    }) as unknown as { body: Statement[] }
  ).body.map((st) => text.slice(st.start, st.end));
const OUT = new URL(
  '../../packages/runtime-js/src/builtins/deep-equal/generated/',
  import.meta.url,
);

describe('generate-node-comparisons', () => {
  it("the vendored files are live Node v24.16.0's text", async () => {
    if (process.version !== 'v24.16.0') return; // CI runs v24.16.0; the sha256 pins hold elsewhere.
    const natives = (process as unknown as { binding(id: string): Record<string, string> }).binding(
      'natives',
    );
    for (const path of Object.keys(PINS)) {
      if (path === 'LICENSE') continue;
      const id = path.replace(/^lib\//, '').replace(/\.js$/, '');
      expect(await readFile(join(VENDOR, path), 'utf8'), id).toBe(natives[id]);
    }
  });

  it('the committed output is what the generator writes (drift check)', async () => {
    await expect(generate('--check')).resolves.toBeDefined();
  });

  it('esbuild gets the vendored text: whole modules byte for byte, selected ones upstream statements', async () => {
    const { built } = await generate('--check');
    const modules = built.modules as { id: string; kind: string; text: string }[];
    expect(modules.filter((m) => m.kind === 'whole').map((m) => m.id)).toEqual([...WHOLE].sort());
    for (const { id, kind, text } of modules) {
      const vendored = await readFile(join(VENDOR, `lib/${id}.js`), 'utf8');
      if (kind === 'whole') {
        expect(text, id).toBe(vendored);
        continue;
      }
      const upstream = statements(vendored);
      const prelude = statements((PRELUDE as Record<string, string>)[id] ?? '');
      let at = -1;
      for (const st of statements(text)) {
        const found = upstream.indexOf(st, at + 1);
        if (found !== -1) {
          at = found;
          continue;
        }
        const frame =
          st === "'use strict';" ||
          /^const \{[\s\w,]*\} = primordials;$/.test(st) ||
          prelude.includes(st) ||
          /^module\.exports = \{ [\w, ]+ \};$/.test(st);
        expect(frame, `${id}: neither upstream nor frame: ${st.slice(0, 120)}`).toBe(true);
      }
    }
  });

  it('reds on a changed vendored source and on a hand-edited output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'node-comparisons-'));
    try {
      const vendor = join(dir, 'vendor');
      cpSync(VENDOR, vendor, { recursive: true });
      const file = join(vendor, 'lib/internal/util/comparisons.js');
      writeFileSync(file, readFileSync(file, 'utf8').replace('kStrict = 2', 'kStrict = 3'));
      await expect(generate('--check', { vendor })).rejects.toThrow(
        'Node source drift: lib/internal/util/comparisons.js',
      );
      const out = join(dir, 'out');
      cpSync(new URL(OUT), out, { recursive: true });
      const js = join(out, 'node-comparisons.js');
      writeFileSync(
        js,
        readFileSync(js, 'utf8').replace('const kStrict = 2;', 'const kStrict = 3;'),
      );
      await expect(generate('--check', { out })).rejects.toThrow(
        'node-comparisons drift: node-comparisons.js',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
