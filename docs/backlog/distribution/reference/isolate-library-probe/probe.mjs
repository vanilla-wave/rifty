// Library probe: do office libraries run in an isolate-host sandbox as in Node? Each generator in
// gen/ (`.cjs` or `.mjs`) runs in a sandbox whose state holds its package closure at
// `/workspace/node_modules` (built with the codec, as no template exists for a snapshot:
// `NotImplementedError('isolate-host.sandbox-template')`, probe only) and under real `node` over the
// same files (the oracle); verify/verify.cjs checks and diffs both outputs in real Node.
//
// From the repo root, after `pnpm install && pnpm --filter @riftydev/isolate-host build`:
//   node docs/backlog/distribution/reference/isolate-library-probe/probe.mjs [--json out.json] [--min-memory] [--keep] [--deps-artifact a.tar.gz] [--dir probe-dir] [--node-runs n] [name…]
// Installs deps/ and verify/ with `npm ci` into a temp dir (network: the npm registry only).
// `--dir`: another probe's gen/, deps/, fixtures.cjs (verify/, trace.cjs stay this one's). A
// generator names its packages and output extension in `// probe-pkg:` / `// probe-ext:` lines
// (else LIBS/EXT below). `--node-runs n` (n > 2): Node runs each generator n times plain (the
// traced run apart), the verdict compares every run's exit code, stdout, stderr and files with the
// first; default 2: the first run and the traced one. `--memory-limit-mb m`: every state's
// `memoryLimitMb` instead of the size-derived one.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const hostDist = join(here, '../../../../../packages/isolate-host/dist');
const { createSandbox } = await import(pathToFileURL(join(hostDist, 'index.js')).href);
const codec = await import(pathToFileURL(join(hostDist, 'codec.js')).href);

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const [, value] = argv.splice(i, 2);
  return value;
};
const jsonOut = flag('--json');
// node_modules from a produceDependencySnapshot artifact (tar.gz) instead of `npm ci` of deps/.
const artifact = flag('--deps-artifact');
const keep = argv.includes('--keep') && argv.splice(argv.indexOf('--keep'), 1); // keep the temp dir (outputs)
const minMemory = argv.includes('--min-memory') && argv.splice(argv.indexOf('--min-memory'), 1);
const probeDir = flag('--dir') ?? here;
const nodeRuns = Math.max(2, Number(flag('--node-runs') ?? 2));
const memoryOverride = Number(flag('--memory-limit-mb')) || undefined;
// kind (the name before '-') → package whose version the result names.
const LIBS = {
  pptx: 'pptxgenjs',
  pdf: 'pdf-lib',
  docx: 'docx',
  xlsx: 'exceljs',
  pdfkit: 'pdfkit',
  mammoth: 'mammoth',
  sheetjs: 'xlsx',
  pdfparse: 'pdf-parse',
  jszip: 'jszip',
  jspdf: 'jspdf',
  pdfmake: 'pdfmake',
  docxtpl: 'docxtemplater',
};
// kind → extension of the output file the generator is handed.
const EXT = {
  pdfkit: 'pdf',
  jspdf: 'pdf',
  pdfmake: 'pdf',
  docxtpl: 'docx',
  jszip: 'zip',
  mammoth: 'html',
  'sheetjs-read': 'csv',
  'sheetjs-write': 'xlsx',
  'xlsx-csv': 'csv',
};
// Generators whose output verify.cjs checks for the canonical content (3 slides, "Quarterly
// report", …); every other one gets the generic check (`any`) and the diff.
const CANONICAL =
  /^(pptx|docx|xlsx|pdf)(-(handled|notnode|write|bundle|browser|workbook|workbook-file|esm))?$/;
const GEN = /\.(cjs|mjs)$/;
const genDir = join(probeDir, 'gen');
// A name is gen/<name>.cjs|.mjs; its kind is the part before '-': pptx-handled → pptx.
const libs = argv.length
  ? argv
  : readdirSync(genDir)
      .filter((f) => GEN.test(f))
      .map((f) => f.replace(GEN, ''))
      .sort();
const genFile = (name) =>
  readdirSync(genDir).find((f) => f.replace(GEN, '') === name && GEN.test(f));
const kindOf = (name) => name.split('-')[0];
const extOf = (name) =>
  EXT[name] ??
  EXT[kindOf(name)] ??
  (['pptx', 'pdf', 'docx', 'xlsx'].includes(kindOf(name)) ? kindOf(name) : 'out');
const MiB = 1 << 20;

// 1. npm ci both manifests into a temp dir.
const work = mkdtempSync(join(tmpdir(), 'isolate-library-probe-'));
const install = (name, base = here) => {
  const dir = join(work, name);
  cpSync(join(base, name, 'package.json'), join(dir, 'package.json'));
  cpSync(join(base, name, 'package-lock.json'), join(dir, 'package-lock.json'));
  execFileSync(
    'npm',
    ['ci', '--no-audit', '--no-fund', '--ignore-scripts', '--registry=https://registry.npmjs.org/'],
    { cwd: dir, stdio: 'ignore' },
  );
  return dir;
};
let deps;
if (artifact) {
  deps = join(work, 'artifact');
  mkdirSync(deps);
  execFileSync('tar', ['-xzf', artifact, '-C', deps, 'payload']);
  deps = join(deps, 'payload');
} else deps = install('deps', probeDir);
const verifyDir = install('verify');
cpSync(join(here, 'verify/verify.cjs'), join(verifyDir, 'verify.cjs'));
// A route whose package is not the top-level copy: route → its package dir in node_modules.
const PKG_DIR = { 'pdfkit-latest': 'pdfmake/node_modules/pdfkit' };
// Versions of the packages the routes name (result JSON `versions`).
const versions = {};
const versionOf = (lib, pkg) => {
  if (!pkg) return undefined;
  const dir = PKG_DIR[lib] ?? pkg;
  const v = JSON.parse(readFileSync(join(deps, 'node_modules', dir, 'package.json'))).version;
  if (!PKG_DIR[lib]) versions[pkg] = v;
  return v;
};

// 2. Fixtures (images, a font), made in real Node: fixtures.cjs names each one's origin.
const fixtures = join(work, 'fixtures');
execFileSync('node', [join(probeDir, 'fixtures.cjs'), fixtures, join(deps, 'node_modules')]);

// 3. Each generator's package closure: the packages its source names (literal `require`/`import`
// specifiers, plus a `// probe-deps:` line) with their dependencies, resolved as Node does in the
// npm tree, each at its own path there. The guest state and the oracle dir hold the same files.
const BUILTIN = new Set(builtinModules);
const pkgOf = (s) =>
  (s.startsWith('@') ? s.split('/').slice(0, 2) : s.split('/').slice(0, 1)).join('/');
const roots = (src) =>
  [
    ...[
      ...src.matchAll(
        /(?:require(?:\.resolve)?|import)\s*\(\s*['"]([^'"]+)['"]\s*\)|from\s+['"]([^'"]+)['"]/g,
      ),
    ].map((m) => m[1] ?? m[2]),
    ...(src.match(/^\/\/ probe-deps: (.*)$/m)?.[1] ?? '').split(/\s+/).filter(Boolean),
  ]
    .filter((s) => !/^(\.|\/|node:)|[${}]/.test(s) && !BUILTIN.has(pkgOf(s)))
    .map(pkgOf);
const resolvePkg = (name, from) => {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, 'node_modules', name);
    if (existsSync(join(p, 'package.json'))) return p;
    if (d === deps || dirname(d) === d) return undefined;
  }
};
const closureOf = (names) => {
  const dirs = new Set();
  const add = (dir) => {
    if (dirs.has(dir)) return;
    dirs.add(dir);
    const m = JSON.parse(readFileSync(join(dir, 'package.json')));
    const want = { ...m.dependencies, ...m.optionalDependencies, ...m.peerDependencies };
    for (const dep of Object.keys(want)) {
      const d = resolvePkg(dep, dir);
      if (d) add(d);
    }
  };
  for (const n of names) {
    const d = resolvePkg(n, deps);
    if (!d) throw new Error(`${n} not installed`);
    add(d);
  }
  return [...dirs].map((d) => relative(deps, d)).sort();
};
// rel path under the state's /workspace → bytes.
const filesOf = (pkgDirs) => {
  const files = new Map();
  const skipped = [];
  for (const rel of pkgDirs) {
    const walk = (abs) => {
      for (const name of readdirSync(abs).sort()) {
        const a = join(abs, name);
        const st = lstatSync(a);
        if (st.isSymbolicLink()) skipped.push(relative(deps, a));
        else if (st.isDirectory()) {
          if (!(abs === join(deps, rel) && name === 'node_modules')) walk(a);
        } else files.set(relative(deps, a), readFileSync(a));
      }
    };
    walk(join(deps, rel));
  }
  for (const name of readdirSync(fixtures))
    files.set(`fixtures/${name}`, readFileSync(join(fixtures, name)));
  return { files, skipped };
};

const verify = (args) => {
  try {
    return JSON.parse(
      execFileSync('node', ['verify.cjs', ...args], { cwd: verifyDir, encoding: 'utf8' }),
    );
  } catch (e) {
    return { ok: false, error: String(e.stdout || e.message).slice(0, 2000) };
  }
};
// Every file under dir (rel → abs), dotfiles left out.
const listLocal = (dir, base = dir, out = new Map()) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const a = join(dir, name);
    if (lstatSync(a).isDirectory()) listLocal(a, base, out);
    else out.set(relative(base, a), a);
  }
  return out;
};

// One state + sandbox + oracle dir per distinct closure.
const states = new Map();
const stateFor = async (pkgDirs) => {
  const key = pkgDirs.join('\n');
  let s = states.get(key);
  if (s) return s;
  const { files, skipped } = filesOf(pkgDirs);
  const fs = new codec.MemoryFsSync();
  for (const dir of codec.GUEST_DIRS) fs.mkdirSync(dir, { recursive: true });
  const oracle = join(work, `oracle-${states.size}`);
  let bytes = 0;
  for (const [rel, data] of files) {
    fs.mkdirSync(dirname(`/workspace/${rel}`), { recursive: true });
    fs.writeFileSync(`/workspace/${rel}`, data);
    mkdirSync(dirname(join(oracle, rel)), { recursive: true });
    writeFileSync(join(oracle, rel), data);
    bytes += data.byteLength;
  }
  // Smallest maxBytes the codec accepts for this tree (its budget units, ADR-0567).
  const fits = (maxBytes) => {
    try {
      return codec.snapshotFs(fs, { template: null, maxBytes });
    } catch {
      return undefined;
    }
  };
  let lo = 0;
  let hi = 1024 * MiB;
  while (hi - lo > 1024) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  const t0 = performance.now();
  const snapshot = fits(hi);
  const snapshotMs = Math.round(performance.now() - t0);
  const maxFsBytes = Math.ceil((hi + 32 * MiB) / MiB) * MiB; // room for the run's own files
  const memoryLimitMb = memoryOverride ?? 2 * (maxFsBytes / MiB) + 64;
  const tc = performance.now();
  const sandbox = await createSandbox({ snapshot, maxFsBytes, maxFileBytes: 32 * MiB });
  const createMs = Math.round(performance.now() - tc);
  await sandbox.writeFile('noop.cjs', '');
  const tn = performance.now();
  await sandbox.exec('noop.cjs', { memoryLimitMb, timeoutMs: 120_000 });
  const noopExecMs = Math.round(performance.now() - tn);
  s = {
    id: states.size,
    sandbox,
    oracle,
    memoryLimitMb,
    info: {
      packages: pkgDirs.length,
      files: files.size,
      bytes,
      skippedLinks: skipped.length,
      budget: hi,
      snapshotBytes: snapshot.byteLength,
      snapshotGzipBytes: gzipSync(snapshot).byteLength, // the host compresses (ADR-0567)
      snapshotMs,
      maxFsBytes,
      memoryLimitMb,
      createMs,
      noopExecMs,
    },
  };
  states.set(key, s);
  console.log(JSON.stringify({ state: s.id, ...s.info }));
  return s;
};
const listGuest = async (sandbox, dir, out = new Map()) => {
  let entries;
  try {
    entries = await sandbox.list(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const p = `${dir}/${e.name}`;
    if (e.type === 'directory') await listGuest(sandbox, p, out);
    else out.set(p, null);
  }
  return out;
};

const DIAG4 = ['pptxgenjs', 'pdf-lib', 'docx', 'exceljs'];
const results = [];
for (const lib of libs) {
  const file = genFile(lib);
  const gen = readFileSync(join(genDir, file));
  const kind = kindOf(lib);
  const src = gen.toString('utf8');
  // `// probe-pkg: a b` (the first is the one whose version the result names; empty: none).
  const pkgLine = src.match(/^\/\/ probe-pkg:(.*)$/m);
  const pkgs = pkgLine ? pkgLine[1].split(/\s+/).filter(Boolean) : [LIBS[kind]];
  const ext = src.match(/^\/\/ probe-ext: (\S+)$/m)?.[1] ?? extOf(lib);
  const state = await stateFor(
    closureOf([...new Set([...(kind === 'diag' ? DIAG4 : []), ...roots(src)])]),
  );
  const { sandbox, oracle, memoryLimitMb } = state;
  const outDir = `out/${lib}`;
  const outRel = `${outDir}/probe.${ext}`;
  // Oracle, under /usr/bin/time: wall seconds and max RSS (KiB), process start included.
  mkdirSync(join(oracle, 'gen'), { recursive: true });
  mkdirSync(join(oracle, outDir), { recursive: true });
  writeFileSync(join(oracle, 'gen', file), gen);
  const costFile = join(work, `cost-${lib}`);
  const n = spawnSync(
    '/usr/bin/time',
    ['-f', '%e %M', '-o', costFile, 'node', `gen/${file}`, outRel],
    { cwd: oracle, encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * MiB },
  );
  const [sec, rssKb] = readFileSync(costFile, 'utf8').trim().split('\n').pop().split(' ');
  const nodeRun = {
    exitCode: n.status,
    stdout: n.stdout,
    stderr: n.stderr,
    ms: Math.round(Number(sec) * 1000),
    maxRssMb: Math.round(Number(rssKb) / 1024),
  };
  // The same run under trace.cjs: builtins loaded (with their require chains) and web globals read.
  // Its files, diffed with the first run's, show what differs between two Node runs (noise).
  const traceDir = `out-trace/${lib}`;
  mkdirSync(join(oracle, traceDir), { recursive: true });
  const traced = spawnSync(
    'node',
    ['-r', join(here, 'trace.cjs'), `gen/${file}`, `${traceDir}/probe.${ext}`],
    { cwd: oracle, encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * MiB },
  );
  // Default (2 runs): the traced run is the second (its stderr carries its TRACE line: its files and
  // exit code count, its streams do not). With --node-runs n > 2: runs 2..n plain, compared in
  // exit code, stdout, stderr and files with the first; the traced run only traces (its preload
  // reaches into worker threads).
  const otherDirs = nodeRuns > 2 ? [] : [traceDir];
  const unstable = [];
  if (nodeRuns === 2 && traced.status !== n.status)
    unstable.push({ run: 2, exitCode: traced.status, stderr: String(traced.stderr).slice(0, 600) });
  for (let i = 2; nodeRuns > 2 && i <= nodeRuns; i++) {
    const dir = `out-run${i}/${lib}`;
    mkdirSync(join(oracle, dir), { recursive: true });
    const r = spawnSync('node', [`gen/${file}`, `${dir}/probe.${ext}`], {
      cwd: oracle,
      encoding: 'utf8',
      timeout: 600_000,
      maxBuffer: 64 * MiB,
    });
    otherDirs.push(dir);
    const d = {};
    if (r.status !== n.status) d.exitCode = r.status;
    // Each run names its own output path: stdout/stderr compared with that path put back.
    const own = (t) => String(t).replaceAll(`${dir}/`, `${outDir}/`);
    if (own(r.stdout) !== n.stdout) d.stdout = own(r.stdout).slice(0, 600);
    if (own(r.stderr) !== n.stderr) d.stderr = own(r.stderr).slice(0, 600);
    if (Object.keys(d).length) unstable.push({ run: i, ...d });
  }
  const nodeSelf = [];
  for (const [rel, a] of listLocal(join(oracle, outDir)))
    for (const other of otherDirs) {
      const b = join(oracle, other, rel);
      const d = existsSync(b) ? verify(['diff', a, b]) : { equal: false, only: 'first run' };
      if (!d.equal) nodeSelf.push({ file: rel, against: other, ...d });
    }
  nodeRun.runs = nodeRuns;
  nodeRun.unstable = unstable;
  nodeRun.selfDiffers = nodeSelf;
  const traceLine = (traced.stderr ?? '').split('\n').find((l) => l.startsWith('TRACE '));
  nodeRun.trace = traceLine
    ? JSON.parse(traceLine.slice(6))
    : { error: String(traced.stderr).slice(0, 2000) };
  // Sandbox.
  await sandbox.writeFile(`gen/${file}`, gen);
  await sandbox.writeFile(`${outDir}/.keep`, '');
  const te = performance.now();
  const run = await sandbox.exec(`gen/${file}`, {
    args: [outRel],
    memoryLimitMb,
    timeoutMs: 180_000,
  });
  const execMs = Math.round(performance.now() - te);
  if (kind === 'diag') {
    // Lines that differ from real node's: what the guest lacks along the libraries' paths.
    const nodeLines = nodeRun.stdout.trim().split('\n');
    const guestLines = run.stdout.trim().split('\n');
    const r = {
      lib,
      state: state.id,
      exitCode: run.exitCode,
      nodeExitCode: nodeRun.exitCode,
      differs: guestLines.filter((l) => !nodeLines.includes(l)),
      nodeOnly: nodeLines.filter((l) => !guestLines.includes(l)),
      stderr: run.stderr,
      trace: nodeRun.trace,
    };
    results.push(r);
    console.log(JSON.stringify(r, null, 1));
    continue;
  }
  const check = CANONICAL.test(lib) ? kind : 'any';
  const nodeMain = join(oracle, outRel);
  const nodeVerdict =
    nodeRun.exitCode === 0 && existsSync(nodeMain) ? verify([check, nodeMain]) : { ok: false };
  let guestVerdict = { ok: false };
  let outBytes;
  // Every file the run wrote under out/<lib>/, guest vs node: verify.cjs diff (OOXML parts with
  // timestamps masked, PDF text with Flate inflated and stamps masked, anything else bytes).
  const files = [];
  if (!run.stateRefused) {
    const guestDir = join(work, `guest-${lib}`);
    const nodeFiles = listLocal(join(oracle, outDir));
    const guestFiles = await listGuest(sandbox, `/workspace/${outDir}`);
    for (const p of guestFiles.keys()) {
      const rel = p.slice(`/workspace/${outDir}/`.length);
      const f = join(guestDir, rel);
      mkdirSync(dirname(f), { recursive: true });
      const data = await sandbox.readFile(p);
      writeFileSync(f, data);
      if (rel === `probe.${ext}`) {
        outBytes = data.byteLength;
        if (run.exitCode === 0) guestVerdict = verify([check, f]);
      }
      files.push(
        nodeFiles.has(rel)
          ? {
              file: rel,
              bytes: [readFileSync(nodeFiles.get(rel)).byteLength, data.byteLength],
              ...verify(['diff', nodeFiles.get(rel), f]),
            }
          : { file: rel, only: 'guest' },
      );
    }
    for (const rel of nodeFiles.keys())
      if (!guestFiles.has(`/workspace/${outDir}/${rel}`)) files.push({ file: rel, only: 'node' });
  }
  // A file that differs between two Node runs too: compared again with random ids normalized
  // (verify.cjs `diff-ids`) — equal only when Node's own two runs are equal that way as well.
  for (const f of files) {
    const self = nodeRun.selfDiffers.filter((d) => d.file === f.file);
    if (f.equal || f.only || !self.length) continue;
    const a = join(oracle, outDir, f.file);
    f.selfEqualIds = self.every(
      (d) => !d.only && verify(['diff-ids', a, join(oracle, d.against, f.file)]).equal === true,
    );
    f.equalIds =
      f.selfEqualIds && verify(['diff-ids', a, join(work, `guest-${lib}`, f.file)]).equal === true;
  }
  const same = {
    exitCode: run.exitCode === nodeRun.exitCode,
    stdout: run.stdout === nodeRun.stdout,
    stderr: run.stderr === nodeRun.stderr,
    files: files.every((f) => f.equal || f.equalIds),
    // The main output read by verify.cjs on both sides (a route writing none, e.g. stdout only: none
    // on either side).
    valid: existsSync(nodeMain)
      ? nodeVerdict.ok === true && guestVerdict.ok === true
      : outBytes === undefined,
  };
  // `node-fails`: Node itself exits non-zero or writes a main output its reader refuses (`same`
  // still says whether the guest matched it); `node-unstable`: Node's runs disagree on exit code,
  // stdout or stderr; `state-refused`: the guest exits 0 but `exec` reports `stateRefused` (its
  // writes not kept; the consumer is told).
  const outcome =
    nodeRun.exitCode !== 0 || (existsSync(nodeMain) && nodeVerdict.ok !== true)
      ? 'node-fails'
      : unstable.length
        ? 'node-unstable'
        : run.termination === 'timeout'
          ? 'hang'
          : run.exitCode !== 0 || run.termination
            ? 'guest-stops'
            : run.stateRefused
              ? 'state-refused'
              : same.stdout && same.stderr && same.files && same.valid
                ? 'equal'
                : 'silent';
  const r = {
    lib,
    file,
    pkg: pkgs.join(' ') || undefined,
    version: versionOf(lib, pkgs[0]),
    ext,
    state: state.id,
    outcome,
    same,
    files,
    node: {
      exitCode: nodeRun.exitCode,
      ms: nodeRun.ms,
      maxRssMb: nodeRun.maxRssMb,
      stdout: nodeRun.stdout.slice(0, 4000),
      stderr: nodeRun.stderr.slice(0, 4000),
      runs: nodeRun.runs,
      unstable: nodeRun.unstable,
      verdict: nodeVerdict,
      selfDiffers: nodeRun.selfDiffers,
      trace: nodeRun.trace,
    },
    guest: {
      ...run,
      stdout: run.stdout.slice(0, 4000),
      stderr: run.stderr.slice(0, 4000),
      memoryLimitMb,
      execMs,
      outBytes,
      verdict: guestVerdict,
    },
  };
  results.push(r);
  console.log(
    JSON.stringify({
      lib,
      outcome,
      same,
      execMs,
      nodeMs: nodeRun.ms,
      nodeRssMb: nodeRun.maxRssMb,
      stderr: run.stderr.slice(0, 600),
    }),
  );
}

// 4. Costs: the empty sandbox's no-op exec; with --min-memory, the smallest memoryLimitMb (4 MiB
// bisection, one run) each state's no-op and each `equal` route fits in.
const empty = await createSandbox();
await empty.writeFile('noop.cjs', '');
const latEmpty = [];
for (let i = 0; i < 5; i++) {
  const t = performance.now();
  await empty.exec('noop.cjs');
  latEmpty.push(performance.now() - t);
}
await empty.destroy();
latEmpty.sort((a, b) => a - b);
const measures = { emptySandboxNoopExecMedianMs: Math.round(latEmpty[2]) };
// Where a template could mount: does require() from /workspace reach /node_modules (Node walks to /)?
const first = [...states.values()][0];
if (first) {
  await first.sandbox.writeFile('/node_modules/probe-root-pkg/index.js', 'module.exports = 42;');
  await first.sandbox.writeFile('root.cjs', "console.log(require('probe-root-pkg'))");
  const root = await first.sandbox.exec('root.cjs', {
    memoryLimitMb: first.memoryLimitMb,
    timeoutMs: 120_000,
  });
  measures.rootNodeModules = root.exitCode === 0 ? root.stdout.trim() : root.stderr.split('\n')[0];
  await first.sandbox.remove('/node_modules');
}
if (minMemory) {
  const okAt = async (sandbox, mb, file, args) => {
    const r = await sandbox.exec(file, { memoryLimitMb: mb, timeoutMs: 180_000, args });
    return r.exitCode === 0 && !r.stateRefused;
  };
  const bisect = async (s, file, args) => {
    let a = 8; // fails
    let b = s.memoryLimitMb; // fits
    if (!(await okAt(s.sandbox, b, file, args))) return undefined;
    while (b - a > 4) {
      const m = Math.floor((a + b) / 2);
      if (await okAt(s.sandbox, m, file, args)) b = m;
      else a = m;
    }
    return b;
  };
  for (const s of states.values()) s.info.minMemoryLimitMbNoop = await bisect(s, 'noop.cjs', []);
  for (const r of results.filter((x) => x.outcome === 'equal')) {
    const s = [...states.values()].find((x) => x.id === r.state);
    r.guest.minMemoryLimitMb = await bisect(s, `gen/${r.file}`, [`out/${r.lib}/probe.${r.ext}`]);
    console.log(
      JSON.stringify({
        lib: r.lib,
        minMemoryLimitMb: r.guest.minMemoryLimitMb,
        noop: s.info.minMemoryLimitMbNoop,
      }),
    );
  }
}
const stateInfo = [...states.values()].map((s) => ({ state: s.id, ...s.info }));
for (const s of states.values()) await s.sandbox.destroy();
console.log(JSON.stringify(measures));
const summary = results
  .filter((r) => r.outcome)
  .map((r) => `${r.outcome.padEnd(12)} ${r.lib}`)
  .join('\n');
console.log(summary);
if (jsonOut)
  writeFileSync(
    jsonOut,
    `${JSON.stringify({ versions, measures, states: stateInfo, results }, null, 2)}\n`,
  );
if (keep) console.log(`kept ${work}`);
else rmSync(work, { recursive: true, force: true });
