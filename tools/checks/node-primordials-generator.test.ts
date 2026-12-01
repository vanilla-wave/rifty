/**
 * `generate-node-primordials.mjs` (ADR-0580): the vendored `per_context/primordials.js` is live Node
 * v24.16.0's text, and the committed file is that text unedited inside Node's per-context wrapper.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINS, VENDOR, generate } from '../publishing/generate-node-primordials.mjs';

const PATH = 'lib/internal/per_context/primordials.js';

describe('generate-node-primordials', () => {
  it("the vendored file is live Node v24.16.0's text", async () => {
    if (process.version !== 'v24.16.0') return; // CI runs v24.16.0; the sha256 pin holds elsewhere.
    const natives = (process as unknown as { binding(id: string): Record<string, string> }).binding(
      'natives',
    );
    expect(await readFile(join(VENDOR, PATH), 'utf8')).toBe(
      natives['internal/per_context/primordials'],
    );
    expect(Object.keys(PINS).sort()).toEqual(['LICENSE', PATH]);
  });

  it("the committed file is Node's text whole in the per-context wrapper (drift check)", async () => {
    const files = (await generate('--check')) as Record<string, string>;
    const text = await readFile(join(VENDOR, PATH), 'utf8');
    const js = files['primordials.js'] as string;
    const head =
      'export default function nodePrimordials(exports, primordials, privateSymbols, perIsolateSymbols) {\n';
    expect(js.slice(js.indexOf(head) + head.length)).toBe(`${text}}\n`);
  });
});
