/**
 * Isolate guest `URL`/`URLSearchParams` beyond WPT (ADR-0590): `fixtures/web-api/url-cases.cjs` —
 * shape, errors, brand checks, the live `searchParams`, constructor shapes, the engine boundary
 * (lengths ≥ 64 KiB, surrogates, NUL, re-entrant coercion), blob URLs and the runtime's own uses,
 * before and after the guest replaces the globals — run unchanged by live `node`, a sandbox `exec`
 * and `runCode`. Every line equals Node's except the declared ones (`DECLARED`: the guest's literal).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeEval, nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const NAME = 'url-cases.cjs';
const source = readFileSync(join(here, 'fixtures/web-api', NAME), 'utf8');
const loud = (feature: string, why: string): string =>
  `throw NotImplementedError NotImplementedError: Not implemented: ${feature} (${why}) | NotImplementedError: Not implemented: ${feature} (${why}) | feature="${feature}" name="NotImplementedError"`;

/** Lines where the guest is not Node, each a declared gap with its owner (compat `isolate-host.md`). */
const DECLARED: Readonly<Record<string, string>> = {
  // `util.inspect.custom` is not called by rifty's inspect on any host (`runtime-js/util-surface-completions`).
  'util.inspect': '["URL {}","URLSearchParams {}"]',
  // No blob URL store in the isolate host (ADR-0590); rifty's `buffer.resolveObjectURL` mints none either.
  'createObjectURL(blob)': loud(
    'isolate-host.URL.createObjectURL',
    'no blob URL store in the rifty isolate host, ADR-0590',
  ),
  // rifty's legacy `url.format` options (`runtime-js/node-url-legacy-format-and-helpers`).
  'url.format(URL, options)': loud('url.format.options', 'an option that changes the href'),
  // rifty's `url` module error headers lack `[CODE]` (`runtime-js/node-error-code-label`).
  'fileURLToPath(non-file)':
    'throw TypeError TypeError: The URL must be of scheme file | TypeError: The URL must be of scheme file | code="ERR_INVALID_URL_SCHEME"',
  'fileURLToPath(encoded slash)':
    'throw TypeError TypeError: File URL path must not include encoded / characters | TypeError: File URL path must not include encoded / characters | code="ERR_INVALID_FILE_URL_PATH" input=URL file:///a%2Fb',
  // rifty's fs path validation (`runtime-js/fs-path-invalid-arg-type`).
  'fs path {}':
    'throw TypeError TypeError: fs path must be string, Buffer, or URL | TypeError: fs path must be string, Buffer, or URL | ',
};

const parse = (stdout: string): Map<string, string> =>
  new Map(
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => {
        const tab = line.indexOf('\t');
        return [line.slice(0, tab), line.slice(tab + 1)] as const;
      }),
  );

let node: Map<string, string>;
beforeAll(async () => {
  if (process.version !== 'v24.16.0')
    throw new Error(`oracle is Node v24.16.0, this is ${process.version}`);
  const dir = mkdtempSync(join(tmpdir(), 'url-cases-'));
  try {
    writeFileSync(join(dir, NAME), source);
    const r = await nodeRun(['--no-deprecation', NAME], { cwd: dir, env: {} });
    expect({ stderr: r.stderr, status: r.status }).toEqual({ stderr: '', status: 0 });
    node = parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function compare(guest: Map<string, string>): void {
  expect([...guest.keys()]).toEqual([...node.keys()]);
  const want = new Map(node);
  for (const [id, literal] of Object.entries(DECLARED)) {
    expect(want.get(id), `${id}: declared, still a gap against Node`).not.toBe(literal);
    want.set(id, literal);
  }
  expect(Object.fromEntries(guest)).toEqual(Object.fromEntries(want));
}

describe('URL/URLSearchParams in the isolate guest equal Node v24.16.0', () => {
  it('as a sandbox exec', { timeout: 120_000 }, async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(NAME, source);
      const r = await sb.exec(NAME);
      expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
      compare(parse(r.stdout));
    } finally {
      await sb.destroy();
    }
  });
  it('as runCode', { timeout: 120_000 }, async () => {
    const r = await runCode(source);
    expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
    compare(parse(r.stdout));
  });
});

/**
 * The first parse builds the engine (ADR-0590 lazy): a fresh program per row, its first parse the
 * row's, equal to Node, whose engine needs no build.
 */
const FIRST_USE: Readonly<Record<string, string>> = {
  // The build reads no intrinsic the guest replaced: the runtime's own uses keep Node's answer.
  'WebAssembly.Instance exports getter replaced': `const d = Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, 'exports');
Object.defineProperty(WebAssembly.Instance.prototype, 'exports', { ...d, get() { throw new Error('guest getter'); } });
const url = require('url');
console.log(url.pathToFileURL('/x y').href, url.fileURLToPath('file:///a%20b'), new URL('http://\u00fc.com/').href);`,
  // A stack overflow during the build is the caller's depth, not memory: an outer frame retries.
  'first parse at the stack limit': `function f(d) { try { return f(d + 1); } catch { return new URL('http://a/x').href; } }
function g(d) { try { return g(d + 1); } catch { return URL.canParse('http://c/'); } }
console.log(f(0), g(0), new URL('http://b/').href);`,
};

describe('the first parse in the isolate guest equals Node v24.16.0', () => {
  for (const [label, code] of Object.entries(FIRST_USE))
    it(label, { timeout: 120_000 }, async () => {
      const node = await nodeEval(code);
      expect({ stderr: node.stderr, code: node.code }).toEqual({ stderr: '', code: 0 });
      const want = { stdout: node.stdout, stderr: '', exitCode: 0 };
      const r = await runCode(code);
      expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual(want);
      const sb = await createSandbox();
      try {
        await sb.writeFile('first.js', code);
        const e = await sb.exec('first.js');
        expect({ stdout: e.stdout, stderr: e.stderr, exitCode: e.exitCode }).toEqual(want);
      } finally {
        await sb.destroy();
      }
    });
});
