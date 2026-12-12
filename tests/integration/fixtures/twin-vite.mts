// Replay on two --ignore-scripts, cpu=wasm32 installs per Vite version.
// pnpm exec tsx tests/integration/fixtures/twin-vite.mts <twins> <v7 npm> <v7 pnpm> <v8 npm> <v8 pnpm>
// <twins>/<name with slash replaced by +>@<version>/node_modules/<name> contains the original twin.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryFsSync, linkView } from '../../../packages/vfs/src/internal/index.ts';
import { twinHost } from './twin-host.ts';
import oracle from './twin-substitution-node-oracle.json' with { type: 'json' };

const [twins, ...trees] = process.argv.slice(2);
if (!twins || trees.length !== 4) throw new Error('expected twins root and four installed trees');
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const enc = new TextEncoder();
function loadHostTreeIntoVfs(vfs: MemoryFsSync, hostDir: string, vfsDir: string) {
  vfs.mkdirSync(vfsDir, { recursive: true });
  for (const name of readdirSync(hostDir)) {
    const src = join(hostDir, name);
    const dst = `${vfsDir}/${name}`;
    const st = lstatSync(src);
    if (st.isSymbolicLink()) vfs.symlinkSync(readlinkSync(src), dst);
    else if (st.isDirectory()) loadHostTreeIntoVfs(vfs, src, dst);
    else if (st.isFile())
      vfs.writeFileSync(dst, new Uint8Array(readFileSync(src)), st.mode & 0o777);
  }
}

function listDist(
  vfs: MemoryFsSync,
  dir: string,
  base = dir,
  out: Record<string, { bytes: number; sha256: string }> = {},
) {
  if (!vfs.existsSync(dir)) return out;
  for (const e of vfs.readdirSync(dir)) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory) listDist(vfs, p, base, out);
    else {
      const b = vfs.readFileBytesSync(p);
      out[p.slice(base.length + 1)] = { bytes: b.byteLength, sha256: sha(b) };
    }
  }
  return out;
}

const host = await twinHost();
try {
  for (const [index, tree] of trees.entries()) {
    const pnpm = index % 2 === 1;
    const vite8 = index >= 2;
    const key = vite8 ? 'vite@8.4.2' : 'vite@7.3.8';
    const lock = pnpm ? 'pnpm-lock.yaml' : 'package-lock.json';
    const vfs = new MemoryFsSync();
    const view = linkView(vfs);
    const version = (path: string): string =>
      JSON.parse(new TextDecoder().decode(view.readFileBytesSync(`${path}/package.json`))).version;
    const modules = '/project/node_modules';
    loadHostTreeIntoVfs(vfs, join(tree, 'node_modules'), modules);
    assert.equal(version(`${modules}/vite`), key.slice(5));
    const lockBytes = readFileSync(join(tree, lock));
    vfs.writeFileSync(`/project/${lock}`, lockBytes);
    const base = pnpm ? `${view.realpathSync(`${modules}/vite`)}/..` : modules;
    const rollup = vite8 ? undefined : version(`${base}/rollup`);
    const deps: [string, string][] = rollup
      ? [
          ['esbuild-wasm', '0.28.2'],
          ['@rollup/wasm-node', rollup],
        ]
      : [['lightningcss-wasm', '1.33.0']];
    for (const [name, version] of deps) {
      const root = `${name.replace('/', '+')}@${version}/node_modules/${name}`;
      loadHostTreeIntoVfs(vfs, join(twins, root), `/.rifty/twins/${root}`);
    }
    if (vite8) {
      const bindings = pnpm ? `${view.realpathSync(`${base}/rolldown`)}/..` : modules;
      assert.equal(version(`${bindings}/@rolldown/binding-wasm32-wasi`), '1.4.0');
    }
    vfs.writeFileSync(
      '/project/package.json',
      enc.encode(JSON.stringify({ private: true, dependencies: { vite: key.slice(5) } })),
    );
    vfs.mkdirSync('/project/src', { recursive: true });
    vfs.writeFileSync(
      '/project/index.html',
      enc.encode(
        '<!doctype html><html><head><title>App</title></head><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n',
      ),
    );
    vfs.writeFileSync(
      '/project/src/style.css',
      enc.encode('.box { color: #ff0000; padding: 8px; }\n'),
    );
    vfs.writeFileSync(
      '/project/src/main.js',
      enc.encode(
        'import "./style.css";\ndocument.getElementById("app").textContent = "hello " + (20 + 22);\n',
      ),
    );

    const build = 'build({ root: "/project", logLevel: "silent" })';
    const prefix = 'import { build } from "vite"; ';
    if (vite8 && !pnpm) {
      vfs.writeFileSync(
        '/project/build.mjs',
        enc.encode(`${prefix + build}.then(() => console.log("built"));`),
      );
      const bare = await host.run(vfs, '/project/build.mjs');
      console.log(key, 'npm unawaited', bare, Object.keys(listDist(vfs, '/project/dist')));
    }
    vfs.writeFileSync(
      '/project/build.mjs',
      enc.encode(`${prefix}await ${build}; console.log("built");`),
    );
    const result = await host.run(vfs, '/project/build.mjs');
    const dist = listDist(vfs, '/project/dist');
    console.log(key, pnpm ? 'pnpm' : 'npm', result, dist);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, 'built');
    assert.deepEqual(dist, oracle.scenarios[key]);
    assert.equal(sha(vfs.readFileBytesSync(`/project/${lock}`)), sha(lockBytes));
    assert.deepEqual(
      result.stderr.split('\n').sort(),
      vite8
        ? ['[redirect] lightningcss@1.33.0']
        : [
            ...Array(2).fill('[redirect] esbuild@0.28.2'),
            ...Array(4).fill(`[redirect] rollup@${rollup}`),
          ],
    );
  }
} finally {
  host.close();
}
