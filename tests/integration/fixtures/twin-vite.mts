// pnpm exec tsx tests/integration/fixtures/twin-vite.mts vite8-npm [--unawaited]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extractTarGz } from '../../../packages/npm-client/src/unpacker.ts';
import { MemoryFsSync, linkView } from '../../../packages/vfs/src/internal/index.ts';
import { twinHost } from './twin-host.ts';
import oracle from './twin-substitution-node-oracle.json' with { type: 'json' };

const [tree, mode] = process.argv.slice(2);
assert.ok(tree && /^vite[78]-(npm|pnpm)$/.test(tree));
const pnpm = tree.endsWith('-pnpm');
const vite8 = tree.startsWith('vite8-');
const fixture = new URL('./registry/vite-trees/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, fixture));
const packages: Record<string, { archive: string; integrity: string; bytes: number }> = JSON.parse(
  read('provenance.json').toString(),
);
const layout: { packages: Record<string, string>; links: Record<string, string> } = JSON.parse(
  read(`${tree}/layout.json`).toString(),
);
const vfs = new MemoryFsSync();
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const enc = new TextEncoder();

async function mount(id: string, root: string) {
  const pkg = packages[id];
  assert.ok(pkg, id);
  const bytes = read(pkg.archive);
  assert.equal(bytes.length, pkg.bytes);
  assert.equal(`sha512-${createHash('sha512').update(bytes).digest('base64')}`, pkg.integrity);
  const files = await extractTarGz(bytes);
  for (const [rel, contents] of Object.entries(files)) {
    const path = `${root}/${rel}`;
    vfs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    vfs.writeFileSync(path, contents);
  }
  const manifest = JSON.parse(
    new TextDecoder().decode(vfs.readFileBytesSync(`${root}/package.json`)),
  );
  assert.equal(`${manifest.name}@${manifest.version}`, id);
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
  const key = vite8 ? 'vite@8.4.2' : 'vite@7.3.8';
  const lock = pnpm ? 'pnpm-lock.yaml' : 'package-lock.json';
  const view = linkView(vfs);
  const version = (path: string): string =>
    JSON.parse(new TextDecoder().decode(view.readFileBytesSync(`${path}/package.json`))).version;
  const modules = '/project/node_modules';

  const lockBytes = read(`${tree}/${lock}`);
  const lockText = lockBytes.toString();
  for (const [dir, id] of Object.entries(layout.packages)) {
    assert.ok(lockText.includes(packages[id]!.integrity), id);
    await mount(id, `${modules}/${dir}`);
  }
  for (const [path, dest] of Object.entries(layout.links)) {
    const link = `${modules}/${path}`;
    vfs.mkdirSync(link.slice(0, link.lastIndexOf('/')), { recursive: true });
    vfs.symlinkSync(dest, link);
  }
  assert.equal(version(`${modules}/vite`), key.slice(5));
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

    await mount(`${name}@${version}`, `/.rifty/twins/${root}`);
  }
  if (vite8) {
    const bindings = pnpm ? `${view.realpathSync(`${base}/rolldown`)}/..` : modules;
    assert.equal(version(`${bindings}/@rolldown/binding-wasm32-wasi`), '1.4.0');
  }

  // The install harness specifies type:commonjs. The measured starter has no type.
  const { dependencies } = JSON.parse(read(`${tree}/package.json`).toString());
  assert.equal(dependencies.vite, key.slice(5));
  vfs.writeFileSync(
    '/project/package.json',
    enc.encode(JSON.stringify({ private: true, dependencies })),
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

  const bare = mode === '--unawaited';
  vfs.writeFileSync(
    '/project/build.mjs',
    enc.encode(
      bare
        ? `${prefix + build}.then(() => console.log("built"));`
        : `${prefix}await ${build}; console.log("built");`,
    ),
  );
  const result = await host.run(vfs, '/project/build.mjs');
  const dist = listDist(vfs, '/project/dist');
  if (bare) {
    console.log(key, tree, result, dist);
  } else {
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

    console.log(tree, 'matched', Object.keys(dist).length, 'files');
  }
} finally {
  host.close();
}
