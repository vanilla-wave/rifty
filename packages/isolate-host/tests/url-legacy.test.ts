/**
 * ADR-0574 Acceptance 2–5 in the isolate guest: Node v24.16.0's own url/querystring test calls and
 * IdnaTestV2 hosts (`runtime-js/tests/fixtures/url-legacy`), each as `node program.cjs <in> <out>`
 * in a sandbox and in live Node over the same files. Equal on every row, the rows whose hostname
 * reaches `toASCII` with a non-ASCII or `xn--` label (`idnaStep`) included, since the guest's `URL`
 * is Node's own ada (ADR-0590; before it, the named gap `url.toASCII`) — but 36 host rows, all of
 * the browser hosts' declared Chromium residual (rifty's `to-ascii.ts` over `URL`, ADR-0574).
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GUEST_DIRS, MemoryFsSync, snapshotFs } from '../src/codec.ts';
import { createSandbox } from '../src/index.ts';
import {
  closureFiles,
  inNode as closureInNode,
  inSandbox as closureInSandbox,
} from './package-closure.ts';
import { nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = fileURLToPath(
  new URL('../../runtime-js/tests/fixtures/url-legacy/', import.meta.url),
);
const read = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');

interface Outcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly out?: string;
}

async function inNode(
  files: Readonly<Record<string, string>>,
  args: readonly string[],
  out?: string,
): Promise<Outcome> {
  expect(process.version).toBe('v24.16.0');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-url-legacy-')));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const r = await nodeRun(args, { cwd: dir, env: {} });
    let text: string | undefined;
    try {
      if (out !== undefined) text = readFileSync(join(dir, out), 'utf8');
    } catch {}
    return {
      stdout: r.stdout,
      stderr: r.stderr.split(dir).join('/workspace'),
      exitCode: r.status,
      out: text,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inSandbox(
  files: Readonly<Record<string, string>>,
  args: readonly string[],
  out?: string,
): Promise<Outcome> {
  const fs = new MemoryFsSync();
  for (const dir of GUEST_DIRS) fs.mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const path = `/workspace/${rel}`;
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, new TextEncoder().encode(text));
  }
  const maxFsBytes = 64 * 2 ** 20;
  const sb = await createSandbox({
    snapshot: snapshotFs(fs, { template: null, maxBytes: maxFsBytes }),
    maxFsBytes,
  });
  try {
    const [entry, ...rest] = args;
    const r = await sb.exec(entry ?? '', { args: rest, timeoutMs: 120_000, memoryLimitMb: 512 });
    let text: string | undefined;
    try {
      if (out !== undefined) text = new TextDecoder().decode(await sb.readFile(out));
    } catch {}
    return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, out: text };
  } finally {
    await sb.destroy();
  }
}

type Rec = { readonly ok?: unknown; readonly throw?: { name?: string; message?: string } };

async function corpus(name: string): Promise<{ node: Rec[]; rifty: Rec[]; step: Set<number> }> {
  const files = {
    'codec.cjs': read('codec.cjs'),
    'replay.cjs': read('replay.cjs'),
    'program.cjs': read('program.cjs'),
    'in.json': read(name),
  };
  const args = ['program.cjs', 'in.json', 'out.json'];
  const node = await inNode(files, args, 'out.json');
  const rifty = await inSandbox(files, args, 'out.json');
  expect(node.exitCode, node.stderr).toBe(0);
  expect(rifty.exitCode, rifty.stderr).toBe(0);
  const step = (JSON.parse(read(name)) as { idnaStep?: number[] }).idnaStep ?? [];
  return {
    node: JSON.parse(node.out ?? '[]'),
    rifty: JSON.parse(rifty.out ?? '[]'),
    step: new Set(step),
  };
}

/** Rows that differ from Node, and how many of them reach `toASCII` with a non-ASCII label. */
function verdict({ node, rifty, step }: { node: Rec[]; rifty: Rec[]; step: Set<number> }) {
  expect(rifty.length).toBe(node.length);
  const wrong: { i: number; node: Rec; rifty: Rec | undefined }[] = [];
  node.forEach((expected, i) => {
    const actual = rifty[i];
    if (JSON.stringify(expected) !== JSON.stringify(actual))
      wrong.push({ i, node: expected, rifty: actual });
  });
  const inStep = wrong.filter((w) => step.has(w.i)).length;
  return { count: wrong.length, inStep, first: wrong.slice(0, 5), wrong };
}

describe('isolate guest: legacy node:url and node:querystring are Node v24.16.0s', () => {
  it('url: 1 314 calls, the 44 non-ASCII-hostname parses included', async () => {
    const result = await corpus('url-calls.json');
    expect(result.step.size).toBe(44);
    expect(verdict(result)).toMatchObject({ count: 0, inStep: 0, first: [] });
  }, 240_000);

  it('querystring: every call of test-querystring*.js', async () => {
    expect(verdict(await corpus('querystring-calls.json'))).toMatchObject({
      count: 0,
      inStep: 0,
      first: [],
    });
  }, 240_000);

  // `toASCII` is the browser host's (`to-ascii.ts`: the WHATWG host parser, here ada's, plus ada's
  // punycode decoder), not ada's `idna::to_ascii`: its declared classes (C0 controls and `%` in a
  // Unicode label, an `xn--` Unicode label, `xn---…`) are the Chromium residual's, row for row.
  it('IdnaTestV2 + probe hosts: equal but for 36 rows of the declared Chromium residual', async () => {
    const { wrong } = verdict(await corpus('hosts.json'));
    const residual = new Map(
      (
        JSON.parse(read('chromium-residual.json')) as {
          rows: { i: number; node: Rec; rifty: Rec }[];
        }
      ).rows.map((row) => [row.i, row]),
    );
    const outside = wrong.filter(
      (w) =>
        JSON.stringify([w.node, w.rifty]) !==
        JSON.stringify([residual.get(w.i)?.node, residual.get(w.i)?.rifty]),
    );
    expect({ count: wrong.length, outside }).toEqual({ count: 36, outside: [] });
  }, 240_000);

  it("a URL the guest assigns later is never called: toASCII keeps Node's", async () => {
    const files = {
      'main.js': `globalThis.URL = function URL() { throw new Error('guest URL called'); };
const url = require('url');
console.log(url.parse('http://a.com/').hostname);
try { url.parse('http://ñ.com/').hostname === 'xn--ida.com' || console.log('not Node'); } catch (e) { console.log(e.name, e.message); }`,
    };
    const r = await inSandbox(files, ['main.js']);
    expect(r.stdout).toBe('a.com\n');
    expect(r.exitCode).toBe(0);
  }, 120_000);
});

const requireFixture = createRequire(join(FIXTURES, 'codec.cjs'));
const DEP_ROWS = requireFixture('./dep0169-rows.cjs') as Record<string, Record<string, string>>;

const GUEST_ROWS = requireFixture('./guest-rows.cjs') as Record<
  string,
  { hosts: string[]; files: Record<string, string> }
>;

// physical: stack-edge-with-owner (oracle + guest) observed ≤ 61.7 s on EPYC 7763 (CI, 10 jobs
// 2026-12-06/07 + #577's list), margin 2.03×: its guest recurses to the isolate thread's stack, 8.3× Node's depth
// (backlog distribution/isolate-host-guest-stack-depth-not-nodes), so 8.3× its calls at the edge.
const GUEST_ROW_MS: Readonly<Record<string, number>> = { 'stack-edge-with-owner': 125_000 };

describe('isolate guest: guest programs around url (guest-rows)', () => {
  for (const [name, row] of Object.entries(GUEST_ROWS)) {
    if (!row.hosts.includes('isolate')) continue;
    it(name, { timeout: GUEST_ROW_MS[name] ?? 60_000 }, async () => {
      const node = await inNode(row.files, ['main.js']);
      const rifty = await inSandbox(row.files, ['main.js']);
      expect({ stdout: rifty.stdout, exitCode: rifty.exitCode }).toEqual({
        stdout: withoutDep0169(node.stdout),
        exitCode: node.exitCode,
      });
    });
  }
});

describe('isolate guest: DEP0169 (declared, never emitted) and DEP0170 rows', () => {
  for (const [name, files] of Object.entries(DEP_ROWS)) {
    it(name, async () => {
      const node = await inNode(files, ['main.js']);
      const rifty = await inSandbox(files, ['main.js']);
      expect({ stdout: rifty.stdout, exitCode: rifty.exitCode }).toEqual({
        stdout: withoutDep0169(node.stdout),
        exitCode: node.exitCode,
      });
    }, 60_000);
  }
});

const ERROR_ROWS = requireFixture('./error-state-rows.cjs') as Record<
  string,
  { files: Record<string, string> }
>;
describe("isolate guest: a guest's Error state never breaks url.parse", () => {
  for (const [name, row] of Object.entries(ERROR_ROWS)) {
    it(name, async () => {
      const node = await inNode(row.files, ['main.js']);
      const rifty = await inSandbox(row.files, ['main.js']);
      expect({ stdout: rifty.stdout, exitCode: rifty.exitCode }).toEqual({
        stdout: withoutDep0169(node.stdout),
        exitCode: node.exitCode,
      });
    }, 60_000);
  }
});

/**
 * Declared (ADR-0574, the user's choice 2026-11-24): rifty never emits DEP0169 (no caller
 * detection). Node's output with its DEP0169 removed: the listener's `warning DEP0169` line, and
 * on stderr the warning and the hint that follows it.
 */
const withoutDep0169 = (stdout: string): string => stdout.replace(/^warning DEP0169\n/gm, '');
const stderrWithoutDep0169 = (stderr: string): string =>
  stderr.replace(/^\(node:<pid>\) \[DEP0169\][^\n]*\n(?:\(Use `<argv0> --trace[^\n]*\n)?/m, '');

const CEILING = requireFixture('./dep0169-ceiling.cjs') as Record<
  string,
  {
    files: Record<string, string>;
    node: { stdout: string; exitCode: number };
    rifty: { stdout: string; exitCode: number };
  }
>;
describe('isolate guest: DEP0169 ceiling rows (each still differs from Node)', () => {
  for (const [name, row] of Object.entries(CEILING)) {
    it(name, async () => {
      const node = await inNode(row.files, ['main.js']);
      const rifty = await inSandbox(row.files, ['main.js']);
      expect([
        { stdout: node.stdout, exitCode: node.exitCode },
        { stdout: rifty.stdout, exitCode: rifty.exitCode },
      ]).toEqual([row.node, row.rifty]);
    }, 60_000);
  }
});

/** The pid in `(node:<pid>)` and the program name in Node's `--trace-*` hint. */
const mask = (stderr: string): string =>
  stderr
    .replace(/^\((?:node|rifty):\d+\)/gm, '(node:<pid>)')
    .replace(/\(Use `\w+ --trace/g, '(Use `<argv0> --trace');

describe('user scenario: parseurl 1.3.3 + legacy url in a sandbox (Acceptance 1)', () => {
  const closure = closureFiles('parseurl', realpathSync(join(here, '../node_modules/parseurl')));
  const files = new Map(closure).set('main.js', readFileSync(join(FIXTURES, 'scenario-main.js')));
  it("Node's five lines, the non-ASCII host's included (ADR-0590); no DEP0169 (declared)", async () => {
    const node = closureInNode(files, 'main.js', 'unused');
    const rifty = await closureInSandbox(files, 'main.js', 'unused');
    expect(node.exitCode, node.stderr).toBe(0);
    expect(node.stdout.split('\n')[3]).toBe('xn--ida.com');
    expect({ stdout: rifty.stdout, exitCode: rifty.exitCode }).toEqual({
      stdout: node.stdout,
      exitCode: 0,
    });
    expect(stderrWithoutDep0169(mask(node.stderr))).toBe('');
    expect(mask(rifty.stderr)).toBe('');
  }, 120_000);
});
