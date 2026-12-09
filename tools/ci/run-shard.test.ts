import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Real Playwright runner over a browserless fixture lane: list → LPT plan → --test-list run → report.
const RUN_SHARD = fileURLToPath(new URL('./run-shard.mjs', import.meta.url));
const CONFIG = fileURLToPath(new URL('./fixtures/playwright.config.ts', import.meta.url));
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');

type Report = { lane: string; shard: number; total: number; listed: string[]; executed: string[] };

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// Awaited, not spawnSync: these rows' children ran 26 s back to back on EPYC 7763 with the
// worker's event loop held; Vitest 3.2 fails a run at 60 s of that (trap vitest-worker-blocked-60s).
async function runShard(spec: string, env: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'run-shard-'));
  dirs.push(cwd);
  const child = spawn(
    process.execPath,
    [RUN_SHARD, 'fixture', spec, process.execPath, PLAYWRIGHT, 'test', '--config', CONFIG],
    {
      cwd,
      env: { ...process.env, ...env, FIXTURE_OUTPUT_DIR: join(cwd, 'out') },
      stdio: ['ignore', 'pipe', 'pipe'], // spawnSync's stdin: EOF at once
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
  const r = { status, stdout };
  const i = spec.split('/')[0];
  let report: Report | undefined;
  try {
    report = JSON.parse(readFileSync(join(cwd, 'test-ids', `fixture-${i}.json`), 'utf8'));
  } catch {}
  return { status: r.status, stdout: r.stdout, report };
}

describe('run-shard over a real Playwright lane', { timeout: 60_000 }, () => {
  it('two shards execute the full --list once, each shard non-empty', async () => {
    const one = await runShard('1/2');
    const two = await runShard('2/2');
    expect([one.status, two.status]).toEqual([0, 0]);
    const [a, b] = [one.report!, two.report!];
    expect(a.listed).toEqual(b.listed);
    expect(a.listed).toHaveLength(4);
    expect(a.executed.length).toBeGreaterThan(0);
    expect(b.executed.length).toBeGreaterThan(0);
    expect([...a.executed, ...b.executed].sort()).toEqual([...a.listed].sort());
  });

  it('reds a shard the plan leaves empty', async () => {
    const r = await runShard('4/4'); // 3 files, 4 shards
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('shard planned zero tests');
  });

  it('reds a Vite dep re-optimize mid-test and names the test', async () => {
    const results = [];
    for (const i of [1, 2, 3]) results.push(await runShard(`${i}/3`, { FIXTURE_REOPTIMIZE: '1' }));
    const red = results.filter((r) => r.status !== 0);
    expect(red).toHaveLength(1);
    expect(red[0].stdout).toMatch(
      /Vite re-optimized dependencies mid-run .* during \[\] › c\.spec\.ts › c may re-optimize/,
    );
  });

  it('runs a one-shard lane whole: tests a spec imports from another file still run', async () => {
    const one = await runShard('1/1', { FIXTURE_IMPORTS: '1' });
    expect(one.status).toBe(0);
    expect(one.report!.listed).toContain(
      '[] › imported/declared.ts › declared in an imported file',
    );
    expect([...one.report!.executed].sort()).toEqual([...one.report!.listed].sort());
  });

  it('reds a multi-shard lane whose imported test --test-list cannot select', async () => {
    const results = [];
    for (const i of [1, 2]) results.push(await runShard(`${i}/2`, { FIXTURE_IMPORTS: '1' }));
    const out = results.map((r) => r.stdout).join('\n');
    expect(results.some((r) => r.status !== 0)).toBe(true);
    expect(out).toContain(
      'planned, not selected: [] › imported/declared.ts › declared in an imported file',
    );
  });
});
