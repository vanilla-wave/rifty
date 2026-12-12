// Replay the measured range rows from npm pack <name>@<version> archives in argv[2].
// The fixture manifest is the list of versions. No installs or downloads here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractTarGz } from '../../../packages/npm-client/src/unpacker.ts';
import { createModuleLoader } from '../../../packages/runtime-js/src/module-loader/index.ts';
import {
  MemoryFsSync,
  resetSyncMirror,
  setSyncMirror,
} from '../../../packages/vfs/src/internal/index.ts';
import { TWIN_CATALOGUE } from '../../../tools/shadow-registry/src/twins/index.ts';
import { twinHost } from './twin-host.ts';
import oracle from './twin-substitution-node-oracle.json' with { type: 'json' };

const dir = process.argv[2];
if (!dir) throw new Error('expected npm pack directory');
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const encode = new TextEncoder();
const host = await twinHost();
try {
  for (const rule of TWIN_CATALOGUE) {
    const pkg = rule.packageName as keyof typeof oracle.rangeBounds;
    for (const [version, expected] of Object.entries(oracle.rangeBounds[pkg])) {
      const vfs = new MemoryFsSync();
      const twin = rule.twin.packageName;
      const root = `/.rifty/twins/${twin.replace('/', '+')}@${version}/node_modules/${twin}`;
      for (const [name, dest] of [
        [pkg, `/project/node_modules/${pkg}`],
        [twin, root],
      ] as const) {
        const path = join(dir, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`);
        for (const [rel, bytes] of Object.entries(await extractTarGz(readFileSync(path)))) {
          const file = `${dest}/${rel}`;
          vfs.mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
          vfs.writeFileSync(file, bytes);
        }
      }
      setSyncMirror(vfs);
      const loader = createModuleLoader(vfs, {
        cwd: '/project',
        twinSubstitution: { catalogue: TWIN_CATALOGUE, ensureTwin: () => root },
      });
      for (const [from, to] of Object.entries(rule.redirects)) {
        assert.equal(
          loader.resolver.resolve(`/project/node_modules/${pkg}/${from}`, {
            fromFile: '/project',
            esm: false,
          }).id,
          `${root}/${to}`,
        );
      }
      if ('parseAstSha' in expected) {
        const mod = (await loader.import('rollup/parseAst')) as {
          parseAst: (s: string) => unknown;
        };
        assert.equal(
          sha(JSON.stringify(mod.parseAst('export const x = 1 + 2;'))),
          expected.parseAstSha,
        );
      } else if ('version' in expected) {
        vfs.writeFileSync(
          '/project/main.mjs',
          encode.encode(`
          import * as compiler from 'esbuild';
          import { createHash } from 'node:crypto';
          const result=await compiler.transform('const x: number = 1 + 2; export default x;', { loader:'ts' });
          console.log(compiler.version,createHash('sha256').update(result.code).digest('hex'));
          await compiler.stop();
        `),
        );
        const result = await host.run(vfs, '/project/main.mjs');
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, `${expected.version} ${expected.transformSha}`);
      } else {
        for (const mod of [loader.require(pkg), await loader.import(pkg)]) {
          const { transform } = mod as { transform: (input: unknown) => { code: Uint8Array } };
          assert.equal(
            sha(
              transform({
                filename: 'a.css',
                code: Buffer.from('.a { color: #ff0000; }'),
                minify: true,
              }).code,
            ),
            expected.transformSha,
          );
        }
      }
      console.log(pkg, version, 'match');
    }
  }
} finally {
  resetSyncMirror();
  host.close();
}
