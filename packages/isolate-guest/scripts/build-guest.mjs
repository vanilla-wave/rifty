#!/usr/bin/env node
/**
 * Build the guest bundle `dist/guest.js` (ADR-0558): one IIFE — Web shim +
 * rifty runtime from workspace source + guest entry — that an embedder
 * evaluates as a classic script inside its V8 isolate.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  LINK,
  metafileInputs,
  recordBundleInputs,
} from '../../../tools/publishing/third-party-notices.mjs';
import { asciiComments } from './ascii-comments.mjs';
import { nextTickLoop } from './next-tick-loop.mjs';
import { nodeStreamCore, withStreamCore } from './node-stream-core.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  absWorkingDir: cwd,
  entryPoints: ['src/guest/entry.ts'],
  // Runtime modules capture timers/codecs at load: the shim evaluates first,
  // whatever the entry's (formatter-sorted) import order.
  inject: ['src/guest/web-shim.ts'],
  plugins: [nodeStreamCore, nextTickLoop],
  outfile: 'dist/guest.js',
  bundle: true,
  target: 'es2022',
  logLevel: 'warning',
  legalComments: 'none',
  footer: { js: LINK }, // licenses: dist/THIRD_PARTY_NOTICES.md (build:libs)
  metafile: true,
  platform: 'browser',
  format: 'iife',
  // The QuickJS vm engine's emscripten loader imports node:module lazily; in
  // the isolate that import rejects ("Not supported") — node:vm is a ceiling here.
  external: ['node:module'],
});
// One byte a character in every isolate that holds it.
const outfile = `${cwd}dist/guest.js`;
writeFileSync(outfile, asciiComments(withStreamCore(readFileSync(outfile, 'utf8'))));
recordBundleInputs(cwd, metafileInputs(result.metafile, cwd), { reset: true });
