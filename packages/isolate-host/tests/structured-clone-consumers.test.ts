/**
 * The three packages the isolate guest's missing `structuredClone`/`markAsUncloneable` stopped
 * (document-generator probe, stop C; ADR-0598): each
 * installed closure laid out as `/workspace/node_modules` in the state and in the oracle's temp dir,
 * the same files, each route `node <file> <out>` on both sides. `jsdom.cjs`, `html-to-docx.cjs`,
 * `html-to-docx-esm.mjs`, `jose-esm.mjs`: the probe's routes, byte for byte. jose signs through `crypto.subtle` (its next
 * stop, unit `distribution/isolate-guest-crypto-subtle`): its claims builder runs to the end without a
 * key (`jose-unsecured.cjs`), its signing route reaches that stop and no other.
 */
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ooxmlParts as parts } from './ooxml-parts.ts';
import { closureFiles, inNode, inSandbox } from './package-closure.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, 'fixtures/structured-clone-consumers');
const pkg = (name: string) => realpathSync(join(here, '../node_modules', name));

function filesFor(name: string, gen: string): Map<string, Uint8Array> {
  const files = new Map(closureFiles(name, pkg(name)));
  files.set(gen, readFileSync(join(FIXTURES, gen)));
  for (const f of readdirSync(join(FIXTURES, 'fixtures')))
    files.set(`fixtures/${f}`, readFileSync(join(FIXTURES, 'fixtures', f)));
  files.set('out/.keep', new Uint8Array());
  return files;
}

async function sameAsNode(name: string, gen: string, out: string) {
  const files = filesFor(name, gen);
  const oracle = inNode(files, gen, out);
  expect(oracle.exitCode, oracle.stderr).toBe(0);
  expect(oracle.stdout).toMatch(/^wrote /);
  const guest = await inSandbox(files, gen, out);
  expect({ stdout: guest.stdout, stderr: guest.stderr, exitCode: guest.exitCode }).toEqual({
    stdout: oracle.stdout,
    stderr: oracle.stderr,
    exitCode: 0,
  });
  return { oracle, guest };
}

describe('stop C packages run as in Node', () => {
  it(
    'jsdom 31.0.1: new JSDOM, DOM edits, getComputedStyle, fragment, serialize',
    { timeout: 300_000 },
    async () => {
      const { oracle, guest } = await sameAsNode('jsdom', 'jsdom.cjs', 'out/page.html');
      expect(new TextDecoder().decode(guest.file)).toBe(new TextDecoder().decode(oracle.file));
    },
  );

  // A data-URL image becomes a `word/media/` part named with 32 random hex digits per run (Node's
  // runs differ by it); normalize only that exact generated identifier across part names and
  // XML/rels references, verifying every reference agrees with the emitted media file.
  const unrandom = (p: Record<string, string>, expectedImages: number): Record<string, string> => {
    const ids = Object.keys(p)
      .map((k) => /^word\/media\/.*?([0-9a-f]{32})\.[^/.]+$/.exec(k)?.[1])
      .filter((id): id is string => id !== undefined)
      .sort();
    expect(ids.length).toBe(expectedImages);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(p)) {
      let nk = k;
      let nv = v;
      const isText = /\.(xml|rels|vml)$/.test(k);
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i] as string;
        const tag = `<img-id-${i}>`;
        nk = nk.split(id).join(tag);
        if (isText) nv = nv.split(id).join(tag);
      }
      out[nk] = nv;
    }
    return out;
  };
  for (const [gen, expectedImages] of [
    ['html-to-docx.cjs', 1],
    ['html-to-docx-esm.mjs', 0],
  ] as const) {
    it(`html-to-docx 2.0.0: ${gen}`, { timeout: 300_000 }, async () => {
      const { oracle, guest } = await sameAsNode('html-to-docx', gen, 'out/report.docx');
      const [want, got] = await Promise.all([
        parts(oracle.file ?? new Uint8Array()),
        parts(guest.file ?? new Uint8Array()),
      ]);
      expect(Object.keys(want)).toContain('word/document.xml');
      expect(unrandom(got, expectedImages)).toEqual(unrandom(want, expectedImages));
    });
  }

  it(
    'jose 6.3.1: the claims builder (UnsecuredJWT encode/decode)',
    { timeout: 180_000 },
    async () => {
      const { oracle, guest } = await sameAsNode('jose', 'jose-unsecured.cjs', 'out/jwt.txt');
      expect(new TextDecoder().decode(guest.file)).toBe(new TextDecoder().decode(oracle.file));
    },
  );

  it(
    'jose 6.3.1: signing passes new SignJWT and stops at crypto.subtle',
    { timeout: 180_000 },
    async () => {
      const files = filesFor('jose', 'jose-esm.mjs');
      const oracle = inNode(files, 'jose-esm.mjs', 'out/jwt.txt');
      expect(oracle).toMatchObject({ exitCode: 0, stderr: '' });
      const guest = await inSandbox(files, 'jose-esm.mjs', 'out/jwt.txt');
      expect(guest.exitCode).toBe(1);
      expect(guest.stdout).toBe('');
      expect(guest.stderr).toContain('Not implemented: isolate-host.crypto.subtle');
      expect(guest.stderr).not.toContain('structuredClone');
    },
  );
});
