// A candidate's prelude: `candidates/<name>.cjs`, or an npm candidate (`candidates/npm-entries.cjs`)
// bundled with esbuild into an IIFE. `native`: none (the guest's own globals).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../../..');
const require = createRequire(import.meta.url);

export async function preludeOf(name) {
  if (name === 'native') return '';
  const npm = require('./candidates/npm-entries.cjs');
  if (!(name in npm)) return readFileSync(join(here, 'candidates', `${name}.cjs`), 'utf8');
  const { build } = await import(pathToFileURL(require.resolve('esbuild', { paths: [root] })).href);
  const r = await build({
    stdin: {
      contents: `require('./candidates/npm-entries.cjs')[${JSON.stringify(name)}]();`,
      resolveDir: here,
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    write: false,
    nodePaths: [join(here, 'deps/node_modules')],
    mainFields: ['main', 'module'],
  });
  return r.outputFiles[0].text;
}
