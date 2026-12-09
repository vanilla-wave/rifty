/**
 * Acceptance carrier of the live sandbox (ADR-0568 §Invariants and scenario: its
 * scenario as tests, I1–I9). The oracle is real `node <path> [args]`, run in
 * sequence over the same files in a fresh temporary directory read as
 * `/workspace` (`support.ts` nodeSequence); the API is typed here, not imported.
 */
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nodeFileExpected } from '../../../tests/browser-unit/fixtures/node-file-programs.ts';
import * as pkg from '../src/index.ts';
import {
  type FileTree,
  type NodeStep,
  childPids,
  nodeSequence,
  rssKb,
  waitFor,
} from './support.ts';

/** The carrier rows (landed; were `it.fails` while the sandbox did not exist). */
const carrier = it;

interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly termination?: 'timeout' | 'memory';
  readonly truncated?: true;
  /** The run ended on its own but its end state was not kept (the reason's code); the state is as before it. */
  readonly stateRefused?: string;
}
interface Entry {
  readonly name: string;
  readonly type: 'file' | 'directory' | 'symlink';
  readonly size: number;
  readonly target?: string;
}
interface Sandbox {
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  list(path?: string): Promise<readonly Entry[]>;
  remove(path: string): Promise<void>;
  exec(
    path: string,
    options?: { args?: readonly string[]; timeoutMs?: number; memoryLimitMb?: number },
  ): Promise<ExecResult>;
  snapshot(): Promise<Uint8Array>;
  destroy(): Promise<void>;
}
interface SandboxOptions {
  readonly snapshot?: Uint8Array;
  /** Per host file op. */
  readonly maxFileBytes?: number;
  /** The sandbox's whole state (the snapshot codec's count). */
  readonly maxFsBytes?: number;
}
const createSandbox = (options?: SandboxOptions): Promise<Sandbox> =>
  (pkg as unknown as { createSandbox: (o?: unknown) => Promise<Sandbox> }).createSandbox(options);

const W = '/workspace';
const bytes = (...b: number[]) => new Uint8Array(b);

/** Every file under `dir`, recursively, as the host API sees it. */
async function tree(sb: Sandbox, dir = W): Promise<FileTree> {
  const out: Record<string, string> = {};
  for (const e of await sb.list(dir)) {
    const path = `${dir}/${e.name}`;
    if (e.type === 'directory') {
      out[`${path}/`] = 'dir';
      Object.assign(out, await tree(sb, path));
    } else out[path] = Buffer.from(await sb.readFile(path)).toString('base64');
  }
  return out;
}

const BUGGY = `const fs = require('fs');
const input = fs.readFileSync(__dirname + '/input.bin');
const pdf = makePdf(input);
fs.writeFileSync(process.argv[2], pdf);
`;
const FIXED = `const fs = require('fs');
const { makePdf } = require('./lib/pdf');
const input = fs.readFileSync(__dirname + '/input.bin');
fs.mkdirSync(require('path').dirname(process.argv[2]), { recursive: true });
fs.writeFileSync(process.argv[2], makePdf(input));
console.log('wrote', process.argv[2], require.main === module);
`;
const PDF_LIB = `exports.makePdf = (input) => Buffer.concat([
  Buffer.from('%PDF-1.4\\n'), input, Buffer.from([0, 0xff, 0x80]), Buffer.from('\\n%%EOF\\n'),
]);
`;
const INPUT = bytes(0, 1, 2, 0xfe, 0xff, 0x0a, 0x0d, 0x80);

describe('write → run → error → fix → run (scenario 1–3)', () => {
  carrier('the model fixes its error and the host reads the binary result', async () => {
    const steps: NodeStep[] = [
      { files: { 'main.js': BUGGY, 'input.bin': INPUT }, run: ['main.js', 'out/report.pdf'] },
      { files: { 'main.js': FIXED, 'lib/pdf.js': PDF_LIB }, run: ['main.js', 'out/report.pdf'] },
    ];
    const oracle = await nodeSequence(steps);
    const sb = await createSandbox();
    try {
      await sb.writeFile('main.js', BUGGY);
      await sb.writeFile(`${W}/input.bin`, INPUT);
      const failed = await sb.exec('main.js', { args: ['out/report.pdf'] });
      expect(failed.exitCode).toBe(1);
      expect(failed.stdout).toBe(oracle[0]?.stdout);
      expect(failed.stderr).toBe(nodeReport(oracle[0]?.stderr ?? ''));
      expect(failed.stderr).toMatch(/^ReferenceError: makePdf is not defined\n/);

      await sb.writeFile('main.js', FIXED);
      await sb.writeFile('lib/pdf.js', PDF_LIB);
      const ok = await sb.exec('main.js', { args: ['out/report.pdf'] });
      expect(ok).toEqual({ stdout: oracle[1]?.stdout, stderr: oracle[1]?.stderr, exitCode: 0 });
      expect(ok.stdout).toBe('wrote out/report.pdf true\n');
      expect(await tree(sb)).toEqual(oracle[1]?.files);
      const pdf = await sb.readFile('out/report.pdf');
      expect(Buffer.from(pdf).toString('base64')).toBe(oracle[1]?.files[`${W}/out/report.pdf`]);
    } finally {
      await sb.destroy();
    }
  });
});

describe('an endless loop and eaten memory are ordinary errors (scenario 4, I1)', () => {
  carrier(
    'timeout and memory leave the files of before the run; the next fix runs',
    async () => {
      const sb = await createSandbox();
      try {
        await sb.writeFile('keep.txt', 'kept');
        await sb.writeFile('loop.js', "require('fs').writeFileSync('partial', 'x'); for (;;) {}");
        const before = await tree(sb);
        const loop = await sb.exec('loop.js', { timeoutMs: 1500 });
        expect(loop).toMatchObject({ exitCode: null, termination: 'timeout' });
        expect(await tree(sb)).toEqual(before);
        for (const code of [
          "const a = []; for (;;) a.push({ x: Math.random(), s: 'y'.repeat(100) })",
          'new Array(2 ** 28).fill(0)',
        ]) {
          await sb.writeFile('mem.js', `require('fs').writeFileSync('partial', 'x'); ${code}`);
          const mem = await sb.exec('mem.js', { memoryLimitMb: 64, timeoutMs: 60_000 });
          expect(mem).toMatchObject({ exitCode: null, termination: 'memory' });
          expect(Object.keys(await tree(sb))).not.toContain(`${W}/partial`);
        }
        await sb.writeFile(
          'fixed.js',
          "console.log(require('fs').readFileSync('keep.txt', 'utf8'))",
        );
        expect(await sb.exec('fixed.js')).toEqual({ stdout: 'kept\n', stderr: '', exitCode: 0 });
      } finally {
        await sb.destroy();
      }
    },
    120_000,
  );
});

describe('only files carry between runs (scenario 5, I2)', () => {
  carrier('a sequence of runs equals the same sequence of node processes', async () => {
    const steps: NodeStep[] = [
      {
        files: {
          'm.js': 'module.exports = { count: 0 };',
          'a.js': `globalThis.leak = 1; process.exitCode = 3; process.chdir('/');
process.on('exit', () => console.log('bye'));
require('./m').count++; setTimeout(() => {}, 10);
require('fs').writeFileSync(__dirname + '/n.txt', String(require('./m').count));`,
          'b.js': `console.log(typeof leak, process.exitCode, require('./m').count,
  require('fs').readFileSync('n.txt', 'utf8'), process.listenerCount('exit'), process.cwd());`,
        },
        run: ['a.js'],
      },
      { files: {}, run: ['b.js'] },
    ];
    const oracle = await nodeSequence(steps);
    const sb = await createSandbox();
    try {
      for (const [name, data] of Object.entries(steps[0]?.files ?? {}))
        await sb.writeFile(name, data);
      for (const [i, step] of steps.entries()) {
        const [path, ...args] = step.run;
        const r = await sb.exec(path as string, { args });
        expect(r).toEqual({
          stdout: oracle[i]?.stdout,
          stderr: oracle[i]?.stderr,
          exitCode: oracle[i]?.exitCode,
        });
        expect(await tree(sb)).toEqual(oracle[i]?.files);
      }
    } finally {
      await sb.destroy();
    }
  });
});

describe('operations take effect one at a time in call order (scenario 6, I4)', () => {
  carrier('writes and runs issued without awaiting apply in order', async () => {
    const sb = await createSandbox();
    try {
      const [, first, , second, last] = await Promise.all([
        sb.writeFile('v.js', "console.log('v1')"),
        sb.exec('v.js'),
        sb.writeFile('v.js', "console.log('v2'); require('fs').writeFileSync('w', 'run2')"),
        sb.exec('v.js'),
        sb.readFile('w'),
      ]);
      expect(first).toEqual({ stdout: 'v1\n', stderr: '', exitCode: 0 });
      expect(second).toEqual({ stdout: 'v2\n', stderr: '', exitCode: 0 });
      expect(Buffer.from(last).toString()).toBe('run2');
    } finally {
      await sb.destroy();
    }
  });
});

describe('destroy is loud and total (scenario 7, I5)', () => {
  carrier('a run and queued operations in flight reject DESTROYED, later ones too', async () => {
    const sb = await createSandbox();
    await sb.writeFile('spin.js', 'for (;;) {}');
    const running = sb.exec('spin.js', { timeoutMs: 30_000 });
    const queued = sb.writeFile('after.txt', 'x');
    const destroyed = sb.destroy();
    const code = { code: 'ERR_ISOLATE_HOST_SANDBOX_DESTROYED' };
    const [run, write] = await Promise.allSettled([running, queued]);
    expect(run).toMatchObject({ status: 'rejected', reason: code });
    expect(write).toMatchObject({ status: 'rejected', reason: code });
    await destroyed;
    await expect(sb.readFile('spin.js')).rejects.toMatchObject(code);
    await expect(sb.exec('spin.js')).rejects.toMatchObject(code);
  });
});

describe('host refusals are loud and name only sandbox paths (scenario 8, I6, I7)', () => {
  carrier('missing file, invalid path; another sandbox is invisible', async () => {
    const a = await createSandbox();
    const b = await createSandbox();
    try {
      const missing = await a.readFile('nope/out.pdf').catch((e: unknown) => e);
      expect(missing).toMatchObject({ code: 'ENOENT', path: `${W}/nope/out.pdf` });
      for (const host of [process.cwd(), tmpdir(), fileURLToPath(new URL('..', import.meta.url))])
        expect(String((missing as Error).message)).not.toContain(host);
      await expect(a.writeFile('bad\0name', 'x')).rejects.toMatchObject({
        code: 'ERR_INVALID_ARG_VALUE',
      });
      await a.writeFile('secret.txt', 'canary-a');
      await b.writeFile(
        'peek.js',
        "const fs = require('fs'); console.log(fs.existsSync('/workspace/secret.txt'), JSON.stringify(fs.readdirSync('/workspace')))",
      );
      expect(await b.exec('peek.js')).toEqual({
        stdout: 'false ["peek.js"]\n',
        stderr: '',
        exitCode: 0,
      });
    } finally {
      await a.destroy();
      await b.destroy();
    }
  });
});

describe('snapshot round trip (scenario 9, I9)', () => {
  carrier('a sandbox created from a snapshot runs over the same files', async () => {
    const sb = await createSandbox();
    await sb.writeFile(
      'main.js',
      "require('fs').writeFileSync('made.bin', Buffer.from([7, 0, 255]))",
    );
    expect((await sb.exec('main.js')).exitCode).toBe(0);
    const files = await tree(sb);
    const snapshot = await sb.snapshot();
    await sb.destroy();
    const again = await createSandbox({ snapshot });
    try {
      expect(await tree(again)).toEqual(files);
      await again.writeFile('read.js', "console.log([...require('fs').readFileSync('made.bin')])");
      expect(await again.exec('read.js')).toEqual({
        stdout: '[ 7, 0, 255 ]\n',
        stderr: '',
        exitCode: 0,
      });
    } finally {
      await again.destroy();
    }
  });
});

describe('ESM entries run as in Node (I2; ADR-0557)', () => {
  const FORMS: Record<string, Record<string, string>> = {
    '.mjs': { 'main.mjs': 'console.log(1)' },
    '"type": "module"': { 'main.js': 'console.log(1)', 'package.json': '{"type":"module"}' },
    'ESM syntax in a typeless .js': { 'main.js': "import fs from 'fs'; console.log(typeof fs)" },
  };
  for (const [form, files] of Object.entries(FORMS)) {
    carrier(`${form}: Node's stdout, stderr and exit code`, async () => {
      const entry = Object.keys(files)[0] as string;
      const node = (await nodeSequence([{ files, run: [entry] }]))[0];
      expect(node?.exitCode).toBe(0);
      const sb = await createSandbox();
      try {
        for (const [name, data] of Object.entries(files)) await sb.writeFile(name, data);
        const r = await sb.exec(entry);
        expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
          stdout: node?.stdout,
          stderr: node?.stderr,
          exitCode: 0,
        });
      } finally {
        await sb.destroy();
      }
    });
  }
});

/**
 * Node's report as rifty prints it (process.md "Fatal error stderr bytes"): without the
 * `<file>:<line>` header (JS cannot read V8's message location), Node's own `node:*`
 * frames and the trailer version projected as `node-file.test.ts` does. The oracle ran
 * under a longer temp path: a string array util.inspect wrapped only for that length is
 * joined again where `/workspace` fits it on one line (80 columns).
 */
function nodeReport(stderr: string): string {
  const lines = stderr.split('\n');
  if (/^\/workspace\/\S+:\d+$/u.test(lines[0] ?? '')) lines.splice(0, 4);
  return nodeFileExpected(
    { stdout: '', stderr: lines.join('\n'), exitCode: 1, root: '\0' },
    'v24.0.0',
  ).stderr.replace(
    /^( *)(\w+: )\[\n((?: +'[^'\n]*',?\n)+) *\]/gmu,
    (whole, indent: string, key: string, items: string) => {
      const one = `${indent}${key}[ ${items.trim().split(/,\n +/u).join(', ')} ]`;
      return one.length <= 80 ? one : whole;
    },
  );
}

/** Scenario 1–2 corpus: each row is a two-run sequence over the same files, compared with node's. */
interface CorpusRow {
  readonly label: string;
  readonly files: Readonly<Record<string, string>>;
  readonly runs: readonly (readonly string[])[];
  /**
   * ⚠️ The report of a failed run differs from Node's (beyond the header): rifty's exact
   * stderr per run, and the backlog item that owns the difference. A change fails until
   * the pin moves; a pin equal to Node fails too.
   */
  readonly pinned?: { readonly owner: string; readonly stderr: readonly string[] };
}
const CORPUS: readonly CorpusRow[] = [
  {
    label:
      'no node -e builtin-module globals in a file; stdout.write without a newline; an empty directory',
    files: {
      'main.js': `process.stdout.write(typeof fs + ' ' + typeof path + ' ' + typeof crypto.randomUUID);
require('fs').mkdirSync('empty/inner', { recursive: true });`,
      'next.js': "console.log(require('fs').readdirSync('empty'))",
    },
    runs: [['main.js'], ['next.js']],
  },
  {
    label: 'process.exit(N) after a write: synchronous, then from a timer',
    files: {
      'sync.js': "require('fs').writeFileSync('s', '1'); process.exit(3)",
      'timer.js': "require('fs').writeFileSync('t', '1'); setTimeout(() => process.exit(4), 10)",
      'listener.js': "process.on('exit', () => require('fs').writeFileSync('l', '1'))",
    },
    runs: [['sync.js'], ['timer.js'], ['listener.js']],
  },
  {
    // Manager gate (2026-11-22): `process.exit` from a microtask ends as `timeout` in `-e`
    // (compat ⚠️, thread #416), which here would roll the run's files back.
    label: 'process.exit(N) after a write: from a promise callback, then from queueMicrotask',
    files: {
      'p.js':
        "require('fs').writeFileSync('p', '1'); Promise.resolve().then(() => process.exit(5))",
      'q.js': "require('fs').writeFileSync('q', '1'); queueMicrotask(() => process.exit(6))",
    },
    runs: [['p.js'], ['q.js']],
  },
  {
    label: 'a throw from queueMicrotask after a write',
    files: {
      'm.js':
        "require('fs').writeFileSync('m', '1'); queueMicrotask(() => { throw new Error('mt') })",
    },
    runs: [['m.js']],
  },
  {
    label: 'relative require, JSON, __filename, __dirname, argv, require.main, relative paths',
    files: {
      'main.js': `const conf = require('./conf.json'); const lib = require('./lib/x');
console.log(conf.name, lib.v, __filename, __dirname, JSON.stringify(process.argv.slice(1)), require.main === module, module.id);
require('fs').writeFileSync('rel/out.txt', require('path').relative(__dirname, __filename));`,
      'conf.json': '{"name":"c"}',
      'lib/x.js': 'exports.v = require.main === module ? "main" : "dep";',
      'rel/.keep': '',
      'second.js': "console.log(require('fs').readFileSync('rel/out.txt', 'utf8'))",
    },
    runs: [['main.js', 'a b', '--flag'], ['second.js']],
  },
  {
    label: 'if (require.main === module) main()',
    files: {
      'cli.js': "function main() { console.log('ran') }\nif (require.main === module) main();\n",
    },
    runs: [['cli.js'], ['./cli.js']],
  },
  {
    label: 'uncaught throw in a dependency names both files',
    files: {
      'main.js': "require('./dep');\n",
      'dep.js': "function f() { throw new TypeError('bad thing') }\nf();\n",
    },
    runs: [['main.js'], ['main.js']],
  },
  {
    label: 'unhandled rejection of an async main',
    files: { 'main.js': "async function main() { throw new Error('boom') }\nmain();\n" },
    runs: [['main.js']],
  },
  {
    label: 'syntax error in the entry, then in a dependency',
    files: { 'a.js': 'const a = ;\n', 'b.js': "require('./dep')\n", 'dep.js': 'let x = {\n' },
    runs: [['a.js'], ['b.js']],
    pinned: {
      owner: 'backlog/runtime-js/module-compile-error-node-syntax-error',
      stderr: [
        "ModuleLoadError: Failed to compile CJS module /workspace/a.js: Unexpected token ';' {\n  code: 'SYNTAX_ERROR',\n  specifier: '/workspace/a.js',\n  importer: '/workspace/a.js',\n  requireStack: undefined\n}\n\nNode.js v24.0.0\n",
        "ModuleLoadError: Failed to compile CJS module /workspace/dep.js: Unexpected token ')'\n    at Object.<anonymous> (/workspace/b.js:1:1) {\n  code: 'SYNTAX_ERROR',\n  specifier: '/workspace/dep.js',\n  importer: '/workspace/dep.js',\n  requireStack: undefined\n}\n\nNode.js v24.0.0\n",
      ],
    },
  },
  {
    // Manager 2026-11-22: a regression on the diagnostics branch compiled this silently, exit 0.
    label: 'an extra closing brace is a SyntaxError: exit 1, no line of the file runs',
    files: {
      'brace.js':
        'function a() {\n  console.log("a");\n}}\nconsole.log("top");\nfunction b() {\n  return 1;\n}\n',
    },
    runs: [['brace.js']],
    pinned: {
      owner: 'backlog/runtime-js/module-compile-error-node-syntax-error',
      stderr: [
        "ModuleLoadError: Failed to compile CJS module /workspace/brace.js: Unexpected identifier 'console' {\n  code: 'SYNTAX_ERROR',\n  specifier: '/workspace/brace.js',\n  importer: '/workspace/brace.js',\n  requireStack: undefined\n}\n\nNode.js v24.0.0\n",
      ],
    },
  },
  {
    // Codec review (manager 2026-11-22): a guest-made NaN/Infinity time or NUL name must
    // never become a state the next run cannot restore. Node refuses all three.
    label: 'utimes with NaN or Infinity and a NUL in a name, then a run over the same files',
    files: {
      't.js': `const fs = require('fs');
fs.writeFileSync('f', 'x');
for (const v of [NaN, Infinity]) { try { fs.utimesSync('f', v, v); console.log('ok', v); } catch (e) { console.log('err', v, e.code); } }
fs.utimesSync('f', 1000, 2000);
fs.utimesSync('f', new Date(NaN), new Date(NaN));
console.log('date-nan keeps', fs.statSync('f').mtimeMs === 2000000);
fs.utimesSync('f', -1e306, -1e306); console.log('negative finite', Number.isFinite(fs.statSync('f').mtimeMs));
try { fs.writeFileSync('a\\0b', 'x'); console.log('nul ok'); } catch (e) { console.log('nul err', e.code); }`,
      'next.js': "console.log(require('fs').readdirSync('.').sort().join(','))",
    },
    runs: [['t.js'], ['next.js']],
  },
  {
    label: 'import() of a CommonJS file: top level, async, eval, new Function, a timer',
    files: {
      'x.js': 'module.exports = 7',
      'i.js': `const show = (m) => console.log(m.default);
import('./x.js').then(show);
(async () => show(await import('./x.js')))();
eval("import('./x.js')").then(show);
new Function("return import('./x.js')")().then(show);
setTimeout(() => import('./x.js').then(show), 5);`,
    },
    runs: [['i.js']],
  },
  {
    // Thread #416 (manager 2026-11-22): a microtask queued by an 'exit' listener runs on a
    // natural exit (Node prints and writes) and does not after an explicit exit().
    label: "an 'exit' listener queues a microtask that writes: natural exit",
    files: {
      'nat.js': `const fs = require('fs');
process.on('exit', () => { queueMicrotask(() => { fs.writeFileSync('late', '1'); console.log('micro') }); console.log('listener') });`,
    },
    runs: [['nat.js']],
  },
  {
    // At a natural exit Node runs its 'exit' listeners' rejections and queued work before
    // it reads the status: a diagnostic and exit 1, an unhandledRejection listener's file,
    // an exitCode set two microtasks later.
    label: "a natural exit's 'exit' listeners: a rejection, its listener, a later exitCode",
    files: {
      'rej.js':
        "require('fs').writeFileSync('a', '1'); process.on('exit', () => { Promise.reject(new Error('r')) })",
      'ur.js':
        "const fs = require('fs'); fs.writeFileSync('b', '1'); process.on('unhandledRejection', () => fs.writeFileSync('l', '1')); process.on('exit', () => { Promise.reject(new Error('r')) })",
      'code.js':
        "process.on('exit', () => { Promise.resolve().then(() => null).then(() => { require('fs').writeFileSync('c', '1'); process.exitCode = 4 }) })",
      // exit() in the listener ends the process: the second rejection runs nothing.
      'once.js':
        "const fs = require('fs'); process.on('unhandledRejection', (r) => { fs.appendFileSync('u', r.message); process.exit(5) }); process.on('exit', () => { Promise.reject(new Error('one')); Promise.reject(new Error('two')) })",
      // Node queues no nextTick once exiting: neither writes, neither changes the status.
      'tick.js':
        "process.on('exit', () => process.nextTick(() => { require('fs').writeFileSync('t', '1'); process.exit(3) }))",
      'urtick.js':
        "const fs = require('fs'); process.on('unhandledRejection', () => { fs.appendFileSync('r', '1'); process.nextTick(() => Promise.reject(new Error('again'))) }); process.on('exit', () => { Promise.reject(new Error('rej')) })",
      // A fatal's status is the 'exit' listeners' exitCode, as Node (PR #486 round 3; was 1).
      'fatal.js':
        "require('fs').writeFileSync('w', '1'); process.on('exit', () => { process.exitCode = 5 }); throw new Error('x')",
    },
    runs: [
      ['rej.js'],
      ['ur.js'],
      ['code.js'],
      ['once.js'],
      ['tick.js'],
      ['urtick.js'],
      ['fatal.js'],
    ],
  },
  {
    label: 'missing module',
    files: { 'main.js': "require('./nope')\n" },
    runs: [['main.js'], ['missing.js']],
  },
];

describe('node <path> corpus in sequences (scenario 2, 5, I2)', () => {
  for (const row of CORPUS) {
    carrier(row.label, async () => {
      const oracle = await nodeSequence(
        row.runs.map((run, i) => ({ files: i === 0 ? row.files : {}, run })),
      );
      const sb = await createSandbox();
      try {
        for (const [name, data] of Object.entries(row.files)) await sb.writeFile(name, data);
        for (const [i, [path, ...args]] of row.runs.entries()) {
          const r = await sb.exec(path as string, { args });
          const o = oracle[i] as (typeof oracle)[number];
          expect(r.stdout).toBe(o.stdout);
          expect(r.exitCode).toBe(o.exitCode);
          if (o.exitCode === 0) expect(r.stderr).toBe(o.stderr);
          else if (row.pinned !== undefined) {
            expect(r.stderr, row.pinned.owner).toBe(row.pinned.stderr[i]);
            expect(r.stderr, 'pinned row equals Node: unpin it').not.toBe(nodeReport(o.stderr));
          } else expect(r.stderr).toBe(nodeReport(o.stderr));
          expect(await tree(sb)).toEqual(o.files);
        }
      } finally {
        await sb.destroy();
      }
    });
  }
});

describe('declared: work queued at exit (compat ⚠️)', () => {
  // Thread #416: work already queued when `process.exit()` runs still runs here
  // (backlog runtime-js/node-eval-work-queued-at-exit-runs); in a sandbox it can write
  // a file Node never writes, and that file is kept.
  // A timer queued beside the exiting one runs nothing, as Node: row below.
  const QUEUED: Record<string, string> = {
    'a microtask queued beside the exiting one': `const fs = require('fs');
Promise.resolve().then(() => process.exit(0));
Promise.resolve().then(() => fs.writeFileSync('late', '1'));`,
  };
  for (const [label, code] of Object.entries(QUEUED)) {
    carrier(`${label} still writes its file (Node: never)`, async () => {
      const o = (await nodeSequence([{ files: { 'q.js': code }, run: ['q.js'] }]))[0];
      expect(Object.keys(o?.files ?? {})).toEqual([`${W}/q.js`]);
      const sb = await createSandbox();
      try {
        await sb.writeFile('q.js', code);
        expect(await sb.exec('q.js')).toEqual({ stdout: '', stderr: '', exitCode: 0 });
        expect((await sb.list()).map((e) => e.name)).toEqual(['late', 'q.js']);
      } finally {
        await sb.destroy();
      }
    });
  }
});

describe('a timer due beside an exit() never runs', () => {
  carrier('a timer queued beside the exiting one writes nothing, as Node', async () => {
    const code = `const fs = require('fs');
setTimeout(() => process.exit(0), 0);
setTimeout(() => fs.writeFileSync('late', '1'), 0);`;
    const o = (await nodeSequence([{ files: { 'q.js': code }, run: ['q.js'] }]))[0];
    expect(Object.keys(o?.files ?? {})).toEqual([`${W}/q.js`]);
    const sb = await createSandbox();
    try {
      await sb.writeFile('q.js', code);
      expect(await sb.exec('q.js')).toEqual({ stdout: '', stderr: '', exitCode: 0 });
      expect((await sb.list()).map((e) => e.name)).toEqual(['q.js']);
    } finally {
      await sb.destroy();
    }
  });
});

describe('declared: an exit-listener microtask after an explicit exit() (compat ⚠️)', () => {
  // Thread #416 (backlog runtime-js/node-eval-work-queued-at-exit-runs): its output is dropped as
  // in Node, but the microtask still runs, and the file it writes is kept.
  carrier("the output matches Node's, the file Node never writes is kept", async () => {
    const code = `const fs = require('fs');
process.on('exit', () => { queueMicrotask(() => { fs.writeFileSync('late', '1'); console.log('micro') }); console.log('listener') });
process.exit(0);`;
    const o = (await nodeSequence([{ files: { 'exp.js': code }, run: ['exp.js'] }]))[0];
    expect(o?.stdout).toBe('listener\n');
    expect(Object.keys(o?.files ?? {})).toEqual([`${W}/exp.js`]);
    const sb = await createSandbox();
    try {
      await sb.writeFile('exp.js', code);
      expect(await sb.exec('exp.js')).toEqual({ stdout: 'listener\n', stderr: '', exitCode: 0 });
      expect((await sb.list()).map((e) => e.name)).toEqual(['exp.js', 'late']);
    } finally {
      await sb.destroy();
    }
  });
});

describe('declared: a run Node ends at once but this host only at its deadline (compat ⚠️)', () => {
  carrier(
    'an uncaught throw followed by an endless microtask chain: timeout, its writes rolled back',
    async () => {
      const code =
        "require('fs').writeFileSync('w', '1'); (function f() { queueMicrotask(f) })(); throw new Error('boom')";
      // Node exits 1 at once and keeps `w`.
      const o = (await nodeSequence([{ files: { 'c.js': code }, run: ['c.js'] }]))[0];
      expect(o?.exitCode).toBe(1);
      expect(Object.keys(o?.files ?? {})).toContain(`${W}/w`);
      const sb = await createSandbox();
      try {
        await sb.writeFile('c.js', code);
        expect(await sb.exec('c.js', { timeoutMs: 2000 })).toMatchObject({
          exitCode: null,
          termination: 'timeout',
        });
        expect((await sb.list()).map((e) => e.name)).toEqual(['c.js']);
      } finally {
        await sb.destroy();
      }
    },
  );
});

describe('declared: the run ends where runCode does, with its file outcome (compat ⚠️)', () => {
  // The lifecycle class (ADR-0568, reference isolate-host-sandbox-lifecycle-class): one
  // representative per outcome; extra files kept is the "work queued at exit" row above.
  carrier(
    'exit(3), then an endless queued microtask: timeout, its writes rolled back',
    async () => {
      const code =
        "require('fs').writeFileSync('w', '1'); queueMicrotask(() => { for (;;) {} }); process.exit(3)";
      // Node exits 3 inside exit() and keeps `w`.
      const o = (await nodeSequence([{ files: { 'x.js': code }, run: ['x.js'] }]))[0];
      expect(o?.exitCode).toBe(3);
      expect(Object.keys(o?.files ?? {})).toContain(`${W}/w`);
      const sb = await createSandbox();
      try {
        await sb.writeFile('x.js', code);
        expect(await sb.exec('x.js', { timeoutMs: 2000 })).toMatchObject({
          exitCode: null,
          termination: 'timeout',
        });
        expect((await sb.list()).map((e) => e.name)).toEqual(['x.js']);
      } finally {
        await sb.destroy();
      }
    },
  );
});

describe('nothing of the guest runs after its run has ended (ADR-0568 §3)', () => {
  // A timer the guest queued fires after the run ended (host timer, in flight); `runCode`
  // disposes the isolate at the result, a sandbox captures its state after it.
  const ROWS: Record<string, { code: string; exitCode: number }> = {
    'a timer queued before an uncaught throw: no output, no file': {
      code: "require('fs').writeFileSync('w', '1'); setTimeout(() => { console.log('ran'); require('fs').writeFileSync('late', '1') }, 0); throw new Error('x')",
      exitCode: 1,
    },
    'an endless timer queued before an uncaught throw: exit 1 at once, the writes kept': {
      code: "require('fs').writeFileSync('w', '1'); setTimeout(() => { for (;;) {} }, 0); throw new Error('x')",
      exitCode: 1,
    },
    'an interval queued before an uncaught throw: never ticks': {
      code: "require('fs').writeFileSync('w', '1'); setInterval(() => require('fs').writeFileSync('iv', '1'), 0); throw new Error('x')",
      exitCode: 1,
    },
    'setImmediate queued before an uncaught throw: never runs': {
      code: "require('fs').writeFileSync('w', '1'); setImmediate(() => require('fs').writeFileSync('im', '1')); throw new Error('x')",
      exitCode: 1,
    },
    "a due timer an 'exit' listener arms at a natural exit: never runs": {
      code: "const fs = require('fs'); fs.writeFileSync('w', '1'); process.on('exit', () => { setTimeout(() => { console.log('T'); fs.writeFileSync('t', '1') }, 0); const e = Date.now() + 20; while (Date.now() < e); })",
      exitCode: 0,
    },
    'a 0 ms timer beside process.exit(3): never runs': {
      // The timer is due before exit(3) (a 20 ms busy wait): its expiry is in flight at the end.
      code: "require('fs').writeFileSync('w', '1'); setTimeout(() => require('fs').writeFileSync('late', '1'), 0); const e = Date.now() + 20; while (Date.now() < e); process.exit(3)",
      exitCode: 3,
    },
  };
  for (const [label, { code, exitCode }] of Object.entries(ROWS)) {
    carrier(label, async () => {
      const o = (await nodeSequence([{ files: { 't.js': code }, run: ['t.js'] }]))[0];
      expect(o?.exitCode).toBe(exitCode);
      // The same files every time: the 0 ms timer was kept only sometimes before.
      for (let i = 0; i < 3; i++) {
        const sb = await createSandbox();
        try {
          await sb.writeFile('t.js', code);
          const r = await sb.exec('t.js', { timeoutMs: 5000 });
          expect({ exitCode: r.exitCode, termination: r.termination, stdout: r.stdout }).toEqual({
            exitCode,
            termination: undefined,
            stdout: o?.stdout,
          });
          expect(await tree(sb)).toEqual(o?.files);
        } finally {
          await sb.destroy();
        }
      }
    });
  }
});

describe('no host delivery reaches the guest after its run has ended (ADR-0568 §3)', () => {
  // isolated-vm reports an unhandled rejection after the microtask checkpoint: the host
  // delivers it while the sandbox captures the state (`runCode` has disposed the isolate).
  const LISTENER =
    "const fs = require('fs'); fs.writeFileSync('kept', '1'); process.on('unhandledRejection', () => { console.log('LATE'); fs.writeFileSync('late', '1') }); globalThis.p = Promise.reject(new Error('r'));";
  const ROWS: Record<string, { code: string; report: boolean }> = {
    'an unhandledRejection listener after an uncaught throw: not run': {
      code: `${LISTENER} throw new Error('x')`,
      report: true,
    },
    'an endless unhandledRejection listener after an uncaught throw: exit 1 at once, writes kept': {
      code: "const fs = require('fs'); fs.writeFileSync('kept', '1'); process.on('unhandledRejection', () => { for (;;) {} }); globalThis.p = Promise.reject(new Error('r')); throw new Error('x')",
      report: true,
    },
    // A guard row, not a RED one: green with the base entry.ts too.
    'a rejected async call before an uncaught throw: only the throw is reported': {
      code: "async function f() { throw new Error('p') } f(); throw new Error('x')",
      report: true,
    },
    'an endless unhandledRejection listener beside process.exit(3): exit 3 at once': {
      code: "const fs = require('fs'); fs.writeFileSync('kept', '1'); process.on('unhandledRejection', () => { for (;;) {} }); globalThis.p = Promise.reject(new Error('r')); process.exit(3)",
      report: false,
    },
  };
  for (const [label, { code, report }] of Object.entries(ROWS)) {
    carrier(label, async () => {
      const o = (await nodeSequence([{ files: { 'r.js': code }, run: ['r.js'] }]))[0];
      const sb = await createSandbox();
      try {
        await sb.writeFile('r.js', code);
        const r = await sb.exec('r.js', { timeoutMs: 5000 });
        expect({ exitCode: r.exitCode, termination: r.termination, stdout: r.stdout }).toEqual({
          exitCode: o?.exitCode,
          termination: undefined,
          stdout: o?.stdout,
        });
        expect(r.stderr).toBe(report ? nodeReport(o?.stderr ?? '') : o?.stderr);
        expect(await tree(sb)).toEqual(o?.files);
      } finally {
        await sb.destroy();
      }
    });
  }
});

describe("the guest's realm while its state is captured (compat ⚠️ sandbox only)", () => {
  // The capture runs in the guest's realm (ADR-0568 §7): code reached through a replaced
  // intrinsic the codec uses runs after the run's status is out.
  carrier("what it prints there is not the run's output", async () => {
    const code =
      "const fs = require('fs'); fs.writeFileSync('a', '1'); const original = DataView.prototype.setUint32; DataView.prototype.setUint32 = function (...args) { DataView.prototype.setUint32 = original; console.log('AFTER'); console.error('AFTER'); fs.writeFileSync('after', '1'); return Reflect.apply(original, this, args) }";
    const o = (await nodeSequence([{ files: { 'c.js': code }, run: ['c.js'] }]))[0];
    const sb = await createSandbox();
    try {
      await sb.writeFile('c.js', code);
      const r = await sb.exec('c.js');
      expect(r).toEqual({ stdout: o?.stdout, stderr: o?.stderr, exitCode: o?.exitCode });
      expect(await tree(sb)).toEqual(o?.files);
    } finally {
      await sb.destroy();
    }
  });
  carrier(
    'declared: a replaced intrinsic can leave any tree the codec accepts, with no stateRefused',
    async () => {
      const code =
        "require('fs').writeFileSync('a', 'x'); const o = DataView.prototype.setUint16; DataView.prototype.setUint16 = function (off, v, le) { return o.call(this, off, v === 97 ? 98 : v, le) }";
      const o = (
        await nodeSequence([{ files: { 'keep.txt': 'k', 'c.js': code }, run: ['c.js'] }])
      )[0];
      expect(o?.exitCode).toBe(0);
      expect(Object.keys(o?.files ?? {})).toContain(`${W}/keep.txt`);
      const sb = await createSandbox();
      try {
        await sb.writeFile('keep.txt', 'k');
        await sb.writeFile('c.js', code);
        expect(await sb.exec('c.js')).toEqual({ stdout: '', stderr: '', exitCode: 0 });
        // Every 'a' (97) in the state's paths became 'b': /workspace is gone.
        await expect(sb.list()).rejects.toMatchObject({ code: 'ENOENT' });
        expect((await sb.list('/')).map((e) => e.name)).toEqual(['tmp', 'workspbce']);
      } finally {
        await sb.destroy();
      }
    },
  );
  carrier(
    'declared: an endless replaced intrinsic ends the run timeout, its writes rolled back',
    async () => {
      const code =
        "require('fs').writeFileSync('a', '1'); DataView.prototype.setUint32 = function () { for (;;) {} }";
      const o = (await nodeSequence([{ files: { 'c.js': code }, run: ['c.js'] }]))[0];
      expect(o?.exitCode).toBe(0);
      const sb = await createSandbox();
      try {
        await sb.writeFile('c.js', code);
        expect(await sb.exec('c.js', { timeoutMs: 2000 })).toMatchObject({
          exitCode: null,
          termination: 'timeout',
        });
        expect((await sb.list()).map((e) => e.name)).toEqual(['c.js']);
      } finally {
        await sb.destroy();
      }
    },
  );
});

describe('limits are loud (scenario 8, I6)', () => {
  carrier('per-file limit on host ops, one state cap for host writes and run results', async () => {
    const sb = await createSandbox({ maxFileBytes: 1024, maxFsBytes: 64 * 1024 });
    try {
      await expect(sb.writeFile('big.bin', new Uint8Array(1025))).rejects.toMatchObject({
        code: 'ERR_FS_FILE_TOO_LARGE',
      });
      await sb.writeFile('make.js', "require('fs').writeFileSync('g.bin', Buffer.alloc(2000, 1))");
      expect(await sb.exec('make.js')).toEqual({ stdout: '', stderr: '', exitCode: 0 });
      expect((await sb.list()).find((e) => e.name === 'g.bin')?.size).toBe(2000);
      await expect(sb.readFile('g.bin')).rejects.toMatchObject({ code: 'ERR_FS_FILE_TOO_LARGE' });
      const before = (await sb.list()).map((e) => e.name);
      await sb.writeFile(
        'fill.js',
        "console.log('done'); require('fs').writeFileSync('huge', Buffer.alloc(100 * 1024))",
      );
      const filled = await sb.exec('fill.js');
      expect(filled).toMatchObject({
        stdout: 'done\n',
        exitCode: 0,
        stateRefused: 'ERR_FS_SNAPSHOT_TOO_LARGE',
      });
      expect((await sb.list()).map((e) => e.name)).toEqual([...before, 'fill.js'].sort());
      // Both views agree after the refusal: the next run does not see `huge` either.
      await sb.writeFile('see.js', "console.log(require('fs').existsSync('huge'))");
      expect((await sb.exec('see.js')).stdout).toBe('false\n');
      for (let i = 0; i < 64; i++) {
        const r = await sb.writeFile(`part${i}.bin`, new Uint8Array(1024)).catch((e: unknown) => e);
        if (r !== undefined) {
          // Some writes fit (the cap is not maxFileBytes), the refused one left nothing.
          expect(i).toBeGreaterThan(8);
          expect(r).toMatchObject({ code: 'ERR_ISOLATE_HOST_SANDBOX_FULL' });
          const names = (await sb.list()).map((e) => e.name);
          expect(names).not.toContain(`part${i}.bin`);
          // A refused write into new directories leaves none of them.
          await expect(
            sb.writeFile(`new/a/b/part${i}.bin`, new Uint8Array(1024)),
          ).rejects.toMatchObject({
            code: 'ERR_ISOLATE_HOST_SANDBOX_FULL',
          });
          expect((await sb.list()).map((e) => e.name)).not.toContain('new');
          await sb.remove('part0.bin');
          await sb.writeFile(`part${i}.bin`, new Uint8Array(1024));
          return;
        }
      }
      throw new Error('64 × 1 KiB host writes never met the 64 KiB cap');
    } finally {
      await sb.destroy();
    }
  });
});

describe('host file ops: names, paths, remove (scenario 8, I3, I7)', () => {
  carrier('special names round-trip; paths never leave the sandbox; remove and sizes', async () => {
    const sb = await createSandbox();
    try {
      const names = ['a b.txt', 'ü-é.txt', 'line\nbreak', 'deep/x/y/z/w/v/u/t/s/r/q.txt'];
      for (const n of names) await sb.writeFile(n, n);
      await sb.writeFile('empty', new Uint8Array(0));
      await sb.writeFile(
        'ls.js',
        `const fs = require('fs');
console.log(JSON.stringify(${JSON.stringify(names)}.map((n) => fs.readFileSync(n, 'utf8') === n)), fs.statSync('empty').size);
fs.writeFileSync('/tmp/t.txt', 'tmp');`,
      );
      expect(await sb.exec('ls.js')).toEqual({
        stdout: '[true,true,true,true] 0\n',
        stderr: '',
        exitCode: 0,
      });
      expect(Buffer.from(await sb.readFile('../../tmp/t.txt')).toString()).toBe('tmp');
      expect(await sb.readFile('empty')).toEqual(new Uint8Array(0));
      const escape = await sb.readFile('../../../etc/passwd').catch((e: unknown) => e);
      expect(escape).toMatchObject({ code: 'ENOENT', path: '/etc/passwd' });
      expect((await sb.list()).find((e) => e.name === 'a b.txt')).toEqual({
        name: 'a b.txt',
        type: 'file',
        size: 7,
      });
      await sb.remove('deep');
      await sb.remove('empty');
      const left = (await sb.list()).map((e) => e.name);
      expect(left).not.toContain('deep');
      expect(left).not.toContain('empty');
      await expect(sb.remove('deep')).rejects.toMatchObject({ code: 'ENOENT', path: `${W}/deep` });
    } finally {
      await sb.destroy();
    }
  });

  carrier(
    'remove: a walk that fails is its own error, as Node fs.rm (ELOOP, ENOTDIR)',
    async () => {
      const make = `const fs = require('fs');
fs.symlinkSync('loop', 'loop'); fs.writeFileSync('file', 'f'); fs.symlinkSync('nope', 'dangling');`;
      const paths = ['loop/child', 'file/child', 'dangling/child', 'missing'];
      // The oracle: Node's fs.rmSync on the same tree, read as /workspace.
      const dir = mkdtempSync(join(tmpdir(), 'isolate-host-rm-walk-'));
      let expected: unknown[];
      try {
        writeFileSync(join(dir, 'make.cjs'), make);
        execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
        expected = paths.map((p) => {
          try {
            rmSync(`${dir}/${p}`, { recursive: true });
            return 'removed';
          } catch (error) {
            return (error as { code?: unknown }).code;
          }
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(expected).toEqual(['ELOOP', 'ENOTDIR', 'ENOENT', 'ENOENT']);
      const sb = await createSandbox();
      try {
        await sb.writeFile('make.cjs', make);
        expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
        const got: unknown[] = [];
        for (const p of paths)
          got.push(
            await sb.remove(p).then(
              () => 'removed',
              (error: { code?: unknown; path?: unknown }) => {
                expect(error.path).toBe(`${W}/${p}`);
                return error.code;
              },
            ),
          );
        expect(got).toEqual(expected);
      } finally {
        await sb.destroy();
      }
    },
  );

  carrier(
    'links a run makes: kept, listed as links, followed by host ops as Node (ADR-0596)',
    async () => {
      const make = `const fs = require('fs');
fs.mkdirSync('d'); fs.writeFileSync('d/f.txt', 'f'); fs.chmodSync('d/f.txt', 0o755);
fs.symlinkSync('d/f.txt', 'rel'); fs.symlinkSync('d', 'dir'); fs.symlinkSync('nowhere', 'dangling');`;
      const see = `const fs = require('fs');
console.log(fs.readlinkSync('rel'), fs.lstatSync('dir').isSymbolicLink(),
  (fs.statSync('rel').mode & 0o7777).toString(8), fs.readFileSync('dir/f.txt', 'utf8'));`;
      // The oracle: the same run, then the host ops as Node's fs does them, on a real directory.
      const dir = mkdtempSync(join(tmpdir(), 'isolate-host-links-'));
      let expected: unknown;
      try {
        writeFileSync(join(dir, 'make.cjs'), make);
        execFileSync(process.execPath, ['make.cjs'], { cwd: dir });
        const listing = (at: string) =>
          readdirSync(join(dir, at), { withFileTypes: true })
            .filter((e) => e.name !== 'make.cjs')
            .map((e) =>
              e.isSymbolicLink()
                ? {
                    name: e.name,
                    type: 'symlink',
                    size: lstatSync(join(dir, at, e.name)).size,
                    target: readlinkSync(join(dir, at, e.name)),
                  }
                : { name: e.name, type: e.isDirectory() ? 'directory' : 'file' },
            )
            .sort((a, b) => (a.name < b.name ? -1 : 1));
        const top = listing('.');
        const read = readFileSync(join(dir, 'rel'), 'utf8');
        writeFileSync(join(dir, 'dir/g.txt'), 'g');
        writeFileSync(join(dir, 'dangling'), 'n');
        rmSync(join(dir, 'dir'), { recursive: true });
        expected = {
          top,
          read,
          d: listing('d'),
          nowhere: readFileSync(join(dir, 'nowhere'), 'utf8'),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      const sb = await createSandbox();
      try {
        await sb.writeFile('make.cjs', make);
        await sb.writeFile('see.cjs', see);
        expect(await sb.exec('make.cjs')).toMatchObject({ exitCode: 0 });
        // The next run sees links and the mode the last one left.
        expect(await sb.exec('see.cjs')).toEqual({
          stdout: 'd/f.txt true 755 f\n',
          stderr: '',
          exitCode: 0,
        });
        const shape = (entries: readonly Entry[]) =>
          entries
            .filter((e) => !e.name.endsWith('.cjs'))
            .map(({ size, ...e }) => (e.type === 'symlink' ? { ...e, size } : e));
        const top = shape(await sb.list());
        const read = Buffer.from(await sb.readFile('rel')).toString();
        await sb.writeFile('dir/g.txt', 'g');
        await sb.writeFile('dangling', 'n');
        await sb.remove('dir');
        expect({
          top,
          read,
          d: shape(await sb.list('d')),
          nowhere: Buffer.from(await sb.readFile('nowhere')).toString(),
        }).toEqual(expected);
        // Hard links stay a loud gap.
        await sb.writeFile('hard.cjs', "require('fs').linkSync('d/f.txt', 'h')");
        const hard = await sb.exec('hard.cjs');
        expect(hard.exitCode).toBe(1);
        expect(hard.stderr).toContain('Not implemented: fs.linkSync');
      } finally {
        await sb.destroy();
      }
    },
  );
});

describe('a lost worker does not repeat a run (I1)', () => {
  carrier(
    'a run whose worker is killed reruns from the same state: its append lands once',
    async () => {
      const sb = await createSandbox();
      try {
        await sb.writeFile('log.txt', 'start\n');
        // After its append the guest holds 300 MiB: a worker past 400 MiB RSS is one that ran
        // the append (the event the kill waits for); then it waits for its timer.
        await sb.writeFile(
          'slow.js',
          "require('fs').appendFileSync('log.txt', 'run\\n'); globalThis.hold = new Uint8Array(300 << 20).fill(1); setTimeout(() => console.log('done'), 3000)",
        );
        const running = sb.exec('slow.js', { timeoutMs: 30_000, memoryLimitMb: 512 });
        const culprit = await waitFor(
          () => childPids().find((pid) => (rssKb(pid) ?? 0) > 400 * 1024),
          10_000,
        );
        process.kill(culprit, 'SIGKILL');
        expect(await running).toEqual({ stdout: 'done\n', stderr: '', exitCode: 0 });
        expect(Buffer.from(await sb.readFile('log.txt')).toString()).toBe('start\nrun\n');
        // The rerun happened: the killed worker is gone and the run resolved anyway.
        expect(childPids()).not.toContain(culprit);
      } finally {
        await sb.destroy();
      }
    },
  );
});
