import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Real Playwright runner (run-shard.mjs → test-ids-reporter.mjs) over a browserless lane whose
// sync bodies hold the worker past a 1 s project timeout (fixtures/past-timeout).
const RUN_SHARD = fileURLToPath(new URL('./run-shard.mjs', import.meta.url));
const CONFIG = fileURLToPath(
  new URL('./fixtures/past-timeout/playwright.config.ts', import.meta.url),
);
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');
const ID = '[] › past-timeout.spec.ts › ';

type Attempt = { id: string; status: string; timed: number; timeout: number };

describe('passed past its own timeout', () => {
  let cwd = '';
  let status: number | null = null;
  let stdout = '';
  let attempts: Attempt[] = [];
  beforeAll(async () => {
    cwd = mkdtempSync(join(tmpdir(), 'past-timeout-'));
    const child = spawn(
      process.execPath,
      [RUN_SHARD, 'past-timeout', '1/1', process.execPath, PLAYWRIGHT, 'test', '--config', CONFIG],
      {
        cwd,
        env: { ...process.env, FIXTURE_OUTPUT_DIR: join(cwd, 'out') },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
    });
    child.stderr.resume();
    status = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    const run = join(cwd, 'test-ids', 'work', 'past-timeout-1.run.json');
    attempts = JSON.parse(readFileSync(run, 'utf8')).tests;
    // 11.3 s of holds + Playwright's start: 14 s locally (load 6–12); correct from a 7763 draw.
  }, 60_000);
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  const of = (title: string) => attempts.filter((a) => a.id === `${ID}${title}`);

  it('the lane stays green: a notice, not a red', () => expect(status).toBe(0));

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
    const notices = stdout
      .split('\n')
      .filter((l) => l.startsWith('::notice title=passed past its own timeout::'))
      .map((l) => l.replace(/ passed in [\d.]+ s,/u, ' passed in N s,'));
    expect(notices.sort()).toEqual(
      [
        `${ID}a sync body past the project timeout passed in N s, its timeout 1.000 s`,
        `${ID}test.setTimeout lowers its own timeout under the hold passed in N s, its timeout 0.400 s`,
        `${ID}fails its first attempt, passes its retry past the timeout passed in N s, its timeout 1.000 s`,
      ]
        .map(
          (n) =>
            `::notice title=passed past its own timeout::past-timeout 1/1: ${n} — the timeout could not fire`,
        )
        .sort(),
    );
  });

  it('a retried test: both attempts recorded, the failed one is no notice', () => {
    expect(
      of('fails its first attempt, passes its retry past the timeout').map((a) => a.status),
    ).toEqual(['failed', 'passed']);
    expect(of('skipped').map((a) => a.status)).toEqual(['skipped']);
  });
});
