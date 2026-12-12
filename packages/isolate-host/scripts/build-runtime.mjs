#!/usr/bin/env node
/**
 * Build the non-API artifacts the package loads (ADR-0557 §4, ADR-0568): `dist/child.js`
 * (Node ESM, isolated-vm external) and `dist/guest.js` — the export's bundle
 * `@riftydev/isolate-guest/guest.js`, copied byte for byte (ADR-0558), so the
 * host tarball stays self-contained; `dist/codec.js`, rifty's MemoryFs and the
 * snapshot codec for the consumer realm.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  BUNDLE_INPUTS,
  LINK,
  metafileInputs,
  recordBundleInputs,
} from '../../../tools/publishing/third-party-notices.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const req = createRequire(import.meta.url);
const guest = req.resolve('@riftydev/isolate-guest/guest.js');
const evalTs = req.resolve('@riftydev/isolate-guest/eval-ts.js');
copyFileSync(guest, `${root}/dist/guest.js`);
copyFileSync(evalTs, `${root}/dist/eval-ts.js`);
// The copy keeps the guest build's input list (its notices travel with it).
const guestInputs = JSON.parse(readFileSync(join(dirname(guest), '..', BUNDLE_INPUTS), 'utf8'));
recordBundleInputs(
  root,
  {
    [`${root}/dist/guest.js`]: guestInputs['dist/guest.js'],
    [`${root}/dist/eval-ts.js`]: guestInputs['dist/eval-ts.js'],
  },
  { reset: true },
);
const child = await build({
  absWorkingDir: root,
  entryPoints: ['src/child/main.ts'],
  outfile: 'dist/child.js',
  bundle: true,
  target: 'es2022',
  logLevel: 'warning',
  legalComments: 'none',
  footer: { js: LINK },
  metafile: true,
  platform: 'node',
  format: 'esm',
  external: ['isolated-vm'],
});
// The consumer realm's MemoryFs + snapshot codec (ADR-0568 §2), loaded by `src/sandbox.ts`.
const codec = await build({
  absWorkingDir: root,
  entryPoints: ['src/codec.ts'],
  outfile: 'dist/codec.js',
  bundle: true,
  target: 'es2022',
  logLevel: 'warning',
  legalComments: 'none',
  metafile: true,
  platform: 'node',
  format: 'esm',
});
for (const r of [child, codec]) recordBundleInputs(root, metafileInputs(r.metafile, root));
