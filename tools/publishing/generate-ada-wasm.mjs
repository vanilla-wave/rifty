// ADR-0590: Node v24.16.0 deps/ada (the URL parser and IDNA of Node's own `URL`) + the port of
// src/node_url.cc's URL binding (ada-wasm/node-url-binding.cpp) → ada.wasm by the pinned wasi-sdk
// (wasm-toolchain.mjs, as ADR-0573's zlib.wasm) → isolate-guest `guest/node-url/generated/`, plus
// Node's WPT URL corpora the isolate-host tests read. Pins (URL + sha256) live in
// generated/sources.json; every download is checked before it is unpacked.
//   --write    fetch, build, write generated/ + the test fixtures
//   --check    no toolchain: committed module, licence and fixtures match sources.json
//   --rebuild  fetch, build in a temp dir, require byte equality with the committed files
// Optional `--cache DIR` (default ~/.cache/rifty-zlib-wasm, shared with zlib: same downloads).
// The module ships raw-deflated (manager decision B, ADR-0590: bundle text is every isolate's cost),
// inflated at the first parse by zlib.wasm; `--check` inflates and compares the wasm's sha256.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { WASI_LIBC_LICENSE, sh, sha256, wasmToolchain } from './wasm-toolchain.mjs';

const args = process.argv.slice(2);
const mode = args[0];
const cacheAt = args.indexOf('--cache');
const cache = cacheAt === -1 ? join(homedir(), '.cache/rifty-zlib-wasm') : args[cacheAt + 1];
if (!['--write', '--check', '--rebuild'].includes(mode) || args.length !== (cacheAt === -1 ? 1 : 3))
  throw new Error('Usage: generate-ada-wasm.mjs --write|--check|--rebuild [--cache DIR]');

const repo = fileURLToPath(new URL('../../', import.meta.url));
const GEN = join(repo, 'packages/isolate-guest/src/guest/node-url/generated');
const FIX = join(repo, 'packages/isolate-host/tests/fixtures/url-wpt');
const BINDING = join(repo, 'tools/publishing/ada-wasm/node-url-binding.cpp');
const pins = JSON.parse(await readFile(join(GEN, 'sources.json'), 'utf8'));
const NODE_DIR = `node-${pins.node.version}`;

const SOURCES = ['ada.cpp', 'node-url-binding.cpp'];
const EXPORTS = [
  'rifty_alloc',
  'rifty_free',
  'rifty_out_of_memory',
  'rifty_href_data',
  'rifty_href_size',
  'rifty_components',
  'rifty_parse',
  'rifty_can_parse',
  'rifty_update',
];
// Node builds ada with simdutf (ADA_USE_SIMDUTF): only its UTF-8↔UTF-32 steps, which ada's own
// fallback does for valid UTF-8, the only input here (the caller's Utf8Value). No URLPattern
// (a ceiling in the guest); no exceptions (an exhausted allocation traps, node-url-binding.cpp).
const FLAGS = [
  '--target=wasm32-wasip1',
  '-mexec-model=reactor',
  '-std=c++20',
  '-Oz',
  '-fno-exceptions',
  '-DNDEBUG',
  '-DADA_INCLUDE_URL_PATTERN=0',
  '-I.',
];
const LINK = ['-Wl,--no-entry', '-Wl,--strip-debug', ...EXPORTS.map((e) => `-Wl,--export=${e}`)];
// Size first: the module's base64 is guest.js text every isolate holds (README §API floors).
const WASM_OPT = ['-Oz', '--strip-debug', '--strip-producers', '--strip-target-features'];
/** Node's zlib (the pinned Node's: `--write`/`--rebuild` run on it only), raw stream, no header or time. */
// memLevel 4: the smallest output of Node v24.16.0's zlib for this module (121 114 B; 8: 127 013).
const DEFLATE = { level: 9, memLevel: 4, windowBits: 15, strategy: 0 };
/** Node's WPT URL corpora (test/fixtures/wpt, BSD-3 + its LICENSE) the isolate-host tests read. */
const FIXTURE_FILES = [
  'test/fixtures/wpt/LICENSE.md',
  'test/fixtures/wpt/url/resources/urltestdata.json',
  'test/fixtures/wpt/url/resources/setters_tests.json',
  'test/fixtures/wpt/url/resources/IdnaTestV2.json',
  'test/fixtures/wpt/url/resources/toascii.json',
];
// libc++/libc++abi (std::string, std::optional) are statically linked: LLVM, Apache-2.0 WITH
// LLVM-exception, whose exception lifts the notice conditions for portions embedded in object
// form; named here all the same.
const LIBCXX_NOTE = `- libc++ and libc++abi (LLVM, from wasi-sdk), statically linked: Apache License v2.0 with
  LLVM Exceptions. The exception: "if, as a result of your compiling your source code, portions
  of this Software are embedded into an Object form of such source code, you may redistribute
  such embedded portions in such Object form without complying with the conditions of Sections
  4(a), 4(b) and 4(d) of the License."
`;

const { fetchPinned, unpackOnce, toolchain, binaryen } = wasmToolchain({
  cache,
  pins,
  label: 'ada-wasm',
});

async function nodeSource() {
  const tarball = await fetchPinned(pins.node);
  const dir = await unpackOnce(
    tarball,
    `${pins.node.sha256}-ada`,
    ['LICENSE', 'deps/ada', 'src/node_url.cc', 'test/fixtures/wpt'].map((m) => `${NODE_DIR}/${m}`),
  );
  return join(dir, NODE_DIR);
}

/** As zlib's: a fresh directory, relative paths, an empty environment; wasm-opt its own step. */
async function build(node, tc, opt) {
  const work = await mkdtemp(join(tmpdir(), 'ada-wasm-'));
  try {
    for (const f of ['ada.cpp', 'ada.h']) await copyFile(join(node, 'deps/ada', f), join(work, f));
    await copyFile(BINDING, join(work, 'node-url-binding.cpp'));
    sh(
      tc.clangxx,
      [`--sysroot=${tc.sysroot}`, ...FLAGS, ...SOURCES, ...LINK, '-o', 'linked.wasm'],
      {
        cwd: work,
        env: { PATH: dirname(tc.clangxx) },
      },
    );
    sh(process.execPath, [opt.wasmOpt, ...WASM_OPT, 'linked.wasm', '-o', 'ada.wasm'], {
      cwd: work,
      env: {},
    });
    return await readFile(join(work, 'ada.wasm'));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function licence(nodeLicense) {
  const ada = nodeLicense.match(
    /^- ada, located at deps\/ada, is licensed as follows:\n {2}"""[\s\S]*?\n {2}"""$/m,
  );
  if (!ada) throw new Error('ada-wasm: Node LICENSE has no deps/ada section');
  const node = nodeLicense.slice(
    0,
    nodeLicense.indexOf('The Node.js license applies to all parts'),
  );
  return [
    'ada.wasm: Node.js deps/ada (ada, the URL parser of Node.js), built by tools/publishing/generate-ada-wasm.mjs.',
    '',
    ada[0],
    '',
    LIBCXX_NOTE,
    '- wasi-libc, statically linked (malloc, free, memcpy, memmove, memset, memcmp):',
    '',
    WASI_LIBC_LICENSE,
    'node-url-binding.cpp and the binding (node-url/ada.ts) port Node.js src/node_url.cc:',
    '',
    node.trimEnd(),
    '',
  ].join('\n');
}

function moduleText(deflated, wasm, meta) {
  return `// Generated by tools/publishing/generate-ada-wasm.mjs; do not edit. ADR-0590.
// Node ${meta.node} deps/ada + node_url.cc's binding → wasm32 reactor, ${meta.toolchain}; ${wasm.length} bytes, sha256 ${meta.sha256}; raw deflate ${deflated.length} bytes. MIT (ada) + others: LICENSE.
export const ADA_WASM_SHA256 = '${meta.sha256}';
export const ADA_WASM_BYTES = ${wasm.length};
/** The module raw-deflated, as base64; a function, so the literal exists only from its first call. */
export function adaWasmDeflated() {
  return '${deflated.toString('base64')}';
}
`;
}
const DTS = `// Generated by tools/publishing/generate-ada-wasm.mjs; do not edit.
export declare const ADA_WASM_SHA256: string;
export declare const ADA_WASM_BYTES: number;
export declare function adaWasmDeflated(): string;
`;

/** Every output file, keyed by absolute path. */
async function render() {
  const [tc, opt, node] = [await toolchain(), await binaryen(), await nodeSource()];
  const wasm = await build(node, tc, opt);
  const toolchainText = `${tc.version} + ${opt.version} (${process.release.name} ${process.version})`;
  const fixtures = {};
  for (const f of FIXTURE_FILES) fixtures[f] = await readFile(join(node, f));
  const licenceText = licence(await readFile(join(node, 'LICENSE'), 'utf8'));
  const meta = { node: pins.node.version, toolchain: toolchainText, sha256: sha256(wasm) };
  const deflated = deflateRawSync(wasm, DEFLATE);
  const sources = {
    node: pins.node,
    toolchain: pins.toolchain,
    binaryen: pins.binaryen,
    build: {
      sources: SOURCES,
      inputs: {
        'deps/ada/ada.cpp': sha256(await readFile(join(node, 'deps/ada/ada.cpp'))),
        'deps/ada/ada.h': sha256(await readFile(join(node, 'deps/ada/ada.h'))),
        // What node-url-binding.cpp ports: a new Node pin re-reads it.
        'src/node_url.cc': sha256(await readFile(join(node, 'src/node_url.cc'))),
        'tools/publishing/ada-wasm/node-url-binding.cpp': sha256(await readFile(BINDING)),
      },
      flags: FLAGS,
      link: LINK,
      wasmOpt: WASM_OPT,
      toolchain: toolchainText,
    },
    wasm: { bytes: wasm.length, sha256: meta.sha256 },
    deflate: { ...DEFLATE, bytes: deflated.length, sha256: sha256(deflated) },
    licence: sha256(licenceText),
    fixtures: Object.fromEntries(Object.entries(fixtures).map(([f, b]) => [f, sha256(b)])),
  };
  const out = {
    [join(GEN, 'ada-wasm.js')]: moduleText(deflated, wasm, meta),
    [join(GEN, 'ada-wasm.d.ts')]: DTS,
    [join(GEN, 'LICENSE')]: licenceText,
    [join(GEN, 'sources.json')]: `${JSON.stringify(sources, null, 2)}\n`,
  };
  for (const [f, b] of Object.entries(fixtures))
    out[join(FIX, f.replace('test/fixtures/wpt/', ''))] = b;
  return out;
}

async function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else out.push(p);
  }
  return out;
}

async function check() {
  const js = await readFile(join(GEN, 'ada-wasm.js'), 'utf8');
  const b64 = js.match(/^ {2}return '([A-Za-z0-9+/=]+)';$/m)?.[1];
  if (!b64) throw new Error('ada-wasm drift: ada-wasm.js has no base64 body');
  // Compared after inflating: the deflate bytes are this Node's zlib's, pinned only by `--rebuild`.
  const deflated = Buffer.from(b64, 'base64');
  const wasm = inflateRawSync(deflated);
  const meta = { node: pins.node.version, toolchain: pins.build.toolchain, sha256: sha256(wasm) };
  const problems = [];
  if (meta.sha256 !== pins.wasm.sha256 || wasm.length !== pins.wasm.bytes)
    problems.push(`ada-wasm.js bytes ${wasm.length}/${meta.sha256} ≠ sources.json`);
  if (js !== moduleText(deflated, wasm, meta)) problems.push('ada-wasm.js text');
  if ((await readFile(join(GEN, 'ada-wasm.d.ts'), 'utf8')) !== DTS) problems.push('ada-wasm.d.ts');
  if (sha256(await readFile(join(GEN, 'LICENSE'))) !== pins.licence) problems.push('LICENSE');
  const binding = 'tools/publishing/ada-wasm/node-url-binding.cpp';
  if (sha256(await readFile(BINDING)) !== pins.build.inputs[binding])
    problems.push(`${binding} changed: run --write`);
  const want = new Map(
    Object.entries(pins.fixtures).map(([f, s]) => [f.replace('test/fixtures/wpt/', ''), s]),
  );
  for (const p of await listFiles(FIX)) {
    const rel = relative(FIX, p);
    if (!want.has(rel)) problems.push(`unpinned fixture ${rel}`);
    else if (sha256(await readFile(p)) !== want.get(rel)) problems.push(`fixture ${rel}`);
    want.delete(rel);
  }
  for (const rel of want.keys()) problems.push(`missing fixture ${rel}`);
  if (problems.length) throw new Error(`ada-wasm drift: ${problems.join('; ')}`);
  console.log(
    `ada-wasm --check: ${wasm.length} bytes, ${meta.sha256}, ${Object.keys(pins.fixtures).length} fixtures`,
  );
}

if (mode === '--check') await check();
else {
  // wasm-opt.js runs on this Node: part of the toolchain, pinned like the rest (the oracle's Node).
  if (process.version !== pins.binaryen.node)
    throw new Error(
      `ada-wasm ${mode}: needs Node ${pins.binaryen.node} (wasm-opt's runtime), running ${process.version}`,
    );
  const out = await render();
  const sources = JSON.parse(out[join(GEN, 'sources.json')]);
  if (mode === '--write') {
    await rm(FIX, { recursive: true, force: true });
    for (const [p, body] of Object.entries(out)) {
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, body);
    }
  } else {
    const drift = [];
    for (const [p, body] of Object.entries(out)) {
      const have = existsSync(p) ? await readFile(p) : null;
      if (!have?.equals(Buffer.from(body))) drift.push(relative(repo, p));
    }
    const extra = (await listFiles(FIX)).filter((p) => !(p in out)).map((p) => relative(repo, p));
    if (drift.length || extra.length)
      throw new Error(
        `ada-wasm --rebuild drift on ${process.platform}-${process.arch} (built ${sources.wasm.sha256}): ${[...drift, ...extra].join(', ')}`,
      );
  }
  console.log(
    `ada-wasm ${mode} on ${process.platform}-${process.arch}: ${sources.build.toolchain}, ${sources.wasm.bytes} bytes, ${sources.wasm.sha256}`,
  );
}
