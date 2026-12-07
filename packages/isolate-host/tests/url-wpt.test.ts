/**
 * Isolate guest `URL` on the WHATWG corpus (ADR-0590): WPT `urltestdata`, `setters_tests`,
 * `IdnaTestV2`, `toascii` (Node v24.16.0's `test/fixtures/wpt`) and a seeded corpus beyond them,
 * `fixtures/url-wpt-run.cjs` run unchanged by live `node`, a sandbox `exec` and `runCode`. Every
 * line equals Node's: no declared row.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeRun } from './support.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const SETS = ['urltestdata', 'setters_tests', 'IdnaTestV2', 'toascii'] as const;
const RUNNER = 'url-wpt-run.cjs';
const runner = readFileSync(join(FIXTURES, RUNNER), 'utf8');
const resources = Object.fromEntries(
  SETS.map((name) => [
    `url-wpt/url/resources/${name}.json`,
    readFileSync(join(FIXTURES, `url-wpt/url/resources/${name}.json`), 'utf8'),
  ]),
);
/** The corpus's output is ~1.8 MB: over `runCode`'s default 1 MiB. */
const maxOutputBytes = 8 * 2 ** 20;

/** The lines that differ, at most 5, and how many: a whole-corpus diff stays readable. */
function differences(guest: string, node: string) {
  const a = guest.split('\n');
  const b = node.split('\n');
  const wrong: { line: number; node?: string; guest?: string }[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if (a[i] !== b[i]) wrong.push({ line: i, node: b[i], guest: a[i] });
  return { count: wrong.length, first: wrong.slice(0, 5) };
}

let node: string;
beforeAll(async () => {
  if (process.version !== 'v24.16.0')
    throw new Error(`oracle is Node v24.16.0, this is ${process.version}`);
  const r = await nodeRun([RUNNER], { cwd: FIXTURES, env: {} });
  expect({ stderr: r.stderr, status: r.status }).toEqual({ stderr: '', status: 0 });
  node = r.stdout;
  // Every set reached: 886 urltestdata, 278 setters, IdnaTestV2, toascii, the seeded corpus.
  const count = (set: string) => node.split('\n').filter((l) => l.startsWith(`${set}\t`)).length;
  expect(count('urltestdata')).toBe(886);
  expect(node.split('\n').filter((l) => l.startsWith('setters.')).length).toBe(278);
  expect(count('IdnaTestV2')).toBeGreaterThan(0);
  expect(count('toascii')).toBeGreaterThan(0);
  expect(count('fuzz')).toBe(4000);
}, 120_000);

describe('URL on the WHATWG corpus in the isolate guest equals Node v24.16.0', () => {
  it('as a sandbox exec', { timeout: 240_000 }, async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(RUNNER, runner);
      for (const [path, text] of Object.entries(resources)) await sb.writeFile(path, text);
      const r = await sb.exec(RUNNER, { maxOutputBytes });
      expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
      expect(differences(r.stdout, node)).toEqual({ count: 0, first: [] });
    } finally {
      await sb.destroy();
    }
  });
  it('as runCode', { timeout: 240_000 }, async () => {
    const data = Object.fromEntries(
      SETS.map((name) => [
        name,
        JSON.parse(resources[`url-wpt/url/resources/${name}.json`] as string),
      ]),
    );
    const r = await runCode(`globalThis.URL_WPT = ${JSON.stringify(data)};\n${runner}`, {
      maxOutputBytes,
    });
    expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
    expect(differences(r.stdout, node)).toEqual({ count: 0, first: [] });
  });
});
