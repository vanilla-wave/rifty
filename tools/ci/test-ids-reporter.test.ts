import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pastTimeoutNotices, timed } from './test-ids-reporter.mjs';

// Real Playwright runner (run-shard.mjs → test-ids-reporter.mjs) over a browserless lane whose
// sync bodies hold the worker past a 1 s project timeout (fixtures/past-timeout).
const RUN_SHARD = fileURLToPath(new URL('./run-shard.mjs', import.meta.url));
const CONFIG = fileURLToPath(
  new URL('./fixtures/past-timeout/playwright.config.ts', import.meta.url),
);
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');
const ID = '[] › past-timeout.spec.ts › ';

type Attempt = { id: string; status: string; timed: number | null; timeout: number };

type Lane = { status: number | null; stdout: string; attempts: Attempt[] };

/** One run-shard lane over the fixture's spec files matching `files`, in `cwd`. */
async function lane(cwd: string, name: string, files: string): Promise<Lane> {
  const child = spawn(
    process.execPath,
    [RUN_SHARD, name, '1/1', process.execPath, PLAYWRIGHT, 'test', '--config', CONFIG, files],
    {
      cwd,
      env: { ...process.env, FIXTURE_OUTPUT_DIR: join(cwd, `out-${name}`) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    stdout += d;
  });
  child.stderr.resume();
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  const run = join(cwd, 'test-ids', 'work', `${name}-1.run.json`);
  return { status, stdout, attempts: JSON.parse(readFileSync(run, 'utf8')).tests };
}

const noticesIn = (stdout: string) =>
  stdout
    .split('\n')
    .filter((l) => l.startsWith('::notice title=passed past its own timeout::'))
    .map((l) => l.replace(/ passed in [\d.]+ s,/u, ' passed in N s,'));

describe('passed past its own timeout', () => {
  let cwd = '';
  let status: number | null = null;
  let stdout = '';
  let attempts: Attempt[] = [];
  let failing: Lane = { status: null, stdout: '', attempts: [] };
  beforeAll(async () => {
    cwd = mkdtempSync(join(tmpdir(), 'past-timeout-'));
    ({ status, stdout, attempts } = await lane(cwd, 'past-timeout', 'past-timeout.spec.ts'));
    failing = await lane(cwd, 'past-timeout-failing', 'failing.spec.ts');
    // 12.1 s of holds + two Playwright starts: ≈ 18 s locally (load 6–24); correct from a 7763 draw.
  }, 60_000);
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  const of = (title: string) => attempts.filter((a) => a.id === `${ID}${title}`);

  it('a notice never reds the lane', () => expect(status).toBe(0));

  it('a test failing past its timeout is `failed` (not `timedOut`), reds its lane, no notice', () => {
    expect(failing.status).toBe(1);
    expect(failing.attempts.map((a) => [a.id, a.status, (a.timed ?? 0) > a.timeout])).toEqual([
      ['[] › failing.spec.ts › fails past the timeout', 'failed', true],
    ]);
    expect(noticesIn(failing.stdout)).toEqual([]);
  });

  it("records each attempt's own timeout: the project's, test.setTimeout's, test.slow()'s", () => {
    expect(
      [
        'under its timeout',
        'a sync body past the project timeout',
        'test.setTimeout raises its own timeout over the hold',
        'test.setTimeout lowers its own timeout under the hold',
        'test.slow triples its own timeout over the hold',
        'test.setTimeout(0): no timeout',
      ].map((t) => of(t).map((a) => a.timeout)),
    ).toEqual([[1000], [1000], [3000], [400], [3000], [0]]);
  });

  it('one notice per passed attempt longer than its own timeout, nothing else', () => {
    expect(noticesIn(stdout).sort()).toEqual(
      [
        `${ID}a sync body past the project timeout passed in N s, its timeout 1.000 s`,
        `${ID}test.setTimeout lowers its own timeout under the hold passed in N s, its timeout 0.400 s`,
        `${ID}the last test before an afterAll › a body past the timeout, then the afterAll passed in N s, its timeout 1.000 s`,
      ]
        .map(
          (n) =>
            `::notice title=passed past its own timeout::past-timeout 1/1: ${n} — the timeout could not fire`,
        )
        .sort(),
    );
  });

  it('every passed attempt has its "After Hooks" step (Playwright 1.60): none left unjudged', () => {
    const passed = attempts.filter((a) => a.status === 'passed');
    expect(passed.length).toBeGreaterThan(0);
    expect(passed.filter((a) => a.timed === null).map((a) => a.id)).toEqual([]);
  });

  it('a skipped test is recorded, no notice', () => {
    expect(of('skipped').map((a) => a.status)).toEqual(['skipped']);
  });
});

describe('a passed attempt with no "After Hooks" step', () => {
  it('has no timed part: null, not its raw duration', () => {
    expect(timed({ duration: 5000, steps: [] })).toBeNull();
  });

  it('is said aloud as not judged, never judged on its raw duration', () => {
    const attempt = { id: '[p] › a.spec.ts › t', status: 'passed', timed: null, timeout: 1000 };
    expect(pastTimeoutNotices('lane', '1/2', [attempt])).toEqual([
      '::notice title=passed past its own timeout::lane 1/2: [p] › a.spec.ts › t not judged — no "After Hooks" step to tell its teardown from the timed part',
    ]);
  });
});
