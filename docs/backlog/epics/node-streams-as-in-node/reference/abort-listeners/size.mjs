// Bytes each variant adds to a browser bundle that already carries PR #471's core (8c) and rifty's
// runtime: esbuild, ESM, browser, es2022, minified, every module outside the variant's own files
// external (io, runtime-js, vfs: in the Workbench/SDK bundles already). Raw and gzip -9.
// Not a product build: the consumer-bundle delta is 8c's measurement (`tools/checks/client-bundle-budget.mjs`).
// usage: node size.mjs TREE   (prepared by prepare.mjs)
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const tree = resolve(process.argv[2] ?? '');
const esbuild = createRequire(join(tree, 'package.json'))('esbuild');
const node = join(tree, 'packages/io/src/streams/node');
/** Externals: any import that leaves the variant's own files. */
const own = (allowed) => ({
  name: 'externals',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      if (a.kind === 'entry-point') return undefined;
      const p = a.path.startsWith('.') ? resolve(a.resolveDir, a.path) : a.path;
      return allowed.some((d) => p.startsWith(d)) ? undefined : { path: a.path, external: true };
    });
  },
});
async function size(entry, allowed) {
  const r = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    plugins: [own(allowed)],
    logLevel: 'silent',
  });
  const bytes = r.outputFiles[0].contents;
  return { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
}
const rows = {
  'A: core + bindings (8c base)': await size(join(node, 'bindings-A.ts'), [node]),
  'B: core-B + bindings': await size(join(node, 'bindings-B.ts'), [node]),
  'C/Cl: c-patch.ts (on top of A)': await size(join(tree, 'al-probe/c-patch.ts'), [
    join(tree, 'al-probe'),
  ]),
  'D: d-globals.ts with PR #472 event_target/abort_controller + node-blob (webidl, Blob, File) + node-errors (on top of A)':
    await size(join(tree, 'al-probe/d/d-globals.ts'), [join(tree, 'al-probe/d')]),
  'D without node-blob: node-event-target bindings + generated + node-errors + node-internal + loud':
    await size(join(tree, 'al-probe/d/node-event-target/bindings.ts'), [
      join(tree, 'al-probe/d/node-event-target'),
      join(tree, 'al-probe/d/node-errors.ts'),
      join(tree, 'al-probe/d/node-internal.ts'),
      join(tree, 'al-probe/d/loud.ts'),
    ]),
  'D: node-blob alone (bindings + generated + byte-store)': await size(
    join(tree, 'al-probe/d/node-blob/bindings.ts'),
    [join(tree, 'al-probe/d/node-blob')],
  ),
  'Df over D: d/fetch-bridge.ts': await size(join(tree, 'al-probe/d/fetch-bridge.ts'), [
    join(tree, 'al-probe/d/fetch-bridge.ts'),
  ]),
  'D: of which node-errors.ts (Node error texts; 8c core carries its own internal/errors slice)':
    await size(join(tree, 'al-probe/d/node-errors.ts'), [join(tree, 'al-probe/d/node-errors.ts')]),
};
for (const [k, v] of Object.entries(rows)) console.log(`${k}: raw ${v.raw} B, gzip ${v.gzip} B`);
