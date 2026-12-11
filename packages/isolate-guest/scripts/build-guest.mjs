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
import { isolateGuestTrim } from './isolate-guest-trim.mjs';
import { nodeStreamCore, withStreamCore } from './node-stream-core.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  absWorkingDir: cwd,
  entryPoints: ['src/guest/entry.ts'],
  // Runtime modules capture timers/codecs at load: the shim evaluates first,
  // whatever the entry's (formatter-sorted) import order.
  inject: ['src/guest/web-shim.ts'],
  plugins: [isolateGuestTrim, nodeStreamCore],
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
// Separate minified lazy chunk for invalid-JS `node -e` TypeScript detection: keeps the 5.3 MB TS
// compiler out of `guest.js` while exposing the exact `node-eval-typescript.ts` classifier and
// caret marker both for off-thread worker isolates and for classic embedders.
const evalTsEntry = `
import { parse as acornParse } from 'acorn';
import {
  nodeEvalConstBindingMarker,
  requiresTypeScriptEvalContext,
} from './node-eval-typescript.ts';

function parsesAsJs(source) {
  try {
    acornParse(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowAwaitOutsideFunction: false,
      allowReturnOutsideFunction: false,
      allowHashBang: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function classify(source) {
  let pos = -1;
  try {
    acornParse(source, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowAwaitOutsideFunction: false,
      allowReturnOutsideFunction: false,
      allowHashBang: true,
    });
    return { isTs: false, pos: -1, marker: null };
  } catch (e) {
    pos = typeof e?.pos === 'number' ? e.pos : -1;
  }
  const isTs = requiresTypeScriptEvalContext(source, parsesAsJs);
  const marker = !isTs && pos >= 0 ? nodeEvalConstBindingMarker(source, pos) : null;
  return { isTs, pos, marker };
}

export { nodeEvalConstBindingMarker, requiresTypeScriptEvalContext };
`;
const evalTsResolveDir = fileURLToPath(
  new URL('../../runtime-js/src/module-loader', import.meta.url),
);
const evalTs = await build({
  absWorkingDir: cwd,
  stdin: {
    contents: evalTsEntry,
    resolveDir: evalTsResolveDir,
    sourcefile: 'eval-ts-entry.ts',
    loader: 'ts',
  },
  outfile: 'dist/eval-ts.js',
  bundle: true,
  minify: true,
  target: 'es2022',
  logLevel: 'warning',
  legalComments: 'none',
  footer: { js: LINK },
  metafile: true,
  platform: 'browser',
  format: 'iife',
  globalName: '__riftyEvalTs',
});
recordBundleInputs(
  cwd,
  { ...metafileInputs(result.metafile, cwd), ...metafileInputs(evalTs.metafile, cwd) },
  { reset: true },
);
