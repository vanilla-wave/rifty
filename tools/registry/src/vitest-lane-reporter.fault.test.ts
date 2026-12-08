/**
 * Vitest lock lanes (ADR-0586): a refusal fails the run naming the key and the test file it was
 * logged during, also one the test caught and survived; no refusal, no failure. Both ways CI runs
 * vitest: run-vitest-shard.mjs (CLI `--reporter`) and plain `vitest run` (config reporters).
 * Real vitest, real route, over a fixture lane (`fixtures/vitest-lane`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { printRegistryEvents } from './lane-reporter.ts';
import { REPO_ROOT } from './registry-mode.ts';
import { startRegistryServer } from './registry-server.ts';

const ROOT = fileURLToPath(new URL('./fixtures/vitest-lane', import.meta.url));
const SHARD = join(REPO_ROOT, 'tools/ci/run-vitest-shard.mjs');
const VITEST = join(REPO_ROOT, 'node_modules/vitest/vitest.mjs');

const dirs: string[] = [];
function laneDir() {
  const dir = mkdtempSync(join(tmpdir(), 'rifty-vitest-lane-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function lane(runner: string, filter: string, dir = laneDir()) {
  // The parent vitest's worker vars would make the child believe it runs inside a worker.
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'NODE_OPTIONS'),
  );
  const config = ['--root', ROOT, '--config', join(ROOT, 'vitest.config.ts')];
  const args =
    runner === 'run-vitest-shard'
      ? [SHARD, 'registry-fixture', '1/1', ...config, filter]
      : [VITEST, 'run', ...config, filter];
  const r = spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...base, RIFTY_REGISTRY_REFUSALS: join(dir, 'refusals.jsonl') },
  });
  // CI colours vitest's summary
  return { status: r.status, out: stripVTControlCharacters(`${r.stdout}\n${r.stderr}`) };
}

describe.each(['run-vitest-shard', 'vitest run'])('%s', { timeout: 60_000 }, (runner) => {
  it('a refusal the test swallowed fails the run, naming the key and the file', () => {
    const r = lane(runner, 'check.ts');
    expect(r.out).toMatch(/Tests {2}2 passed/);
    expect(r.status).toBe(1);
    expect(r.out).toContain('metadata request GET /left-pad');
    expect(r.out).toContain('during: swallows-refusal.check.ts');
    expect(r.out).not.toContain('during: clean.check.ts');
  });

  it('no refusal, no failure', () => {
    const r = lane(runner, 'clean');
    expect(r.out).toMatch(/Tests {2}1 passed/);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('refused');
  });

  it('a nested run leaves the parent lane’s earlier refusal to the parent', async () => {
    const dir = laneDir();
    const log = join(dir, 'refusals.jsonl');
    const parent = await startRegistryServer(
      {
        RIFTY_REGISTRY: 'lock',
        RIFTY_REGISTRY_UPSTREAM: 'http://127.0.0.1:9/',
        RIFTY_REGISTRY_REFUSALS: log,
      },
      { lockRoots: [], cacheDir: join(dir, 'cache') },
    );
    try {
      expect((await fetch(`${parent.url}left-pad`)).status).toBe(410);
    } finally {
      await parent.close();
    }
    const r = lane(runner, 'clean', dir);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('refused');
    expect(existsSync(log) && readFileSync(log, 'utf8')).toContain('GET /left-pad');
  });
});

it('an allowlisted read in a vitest lane has no owner: red, named (entries name Playwright tests)', () => {
  const lines: string[] = [];
  const err = vi.spyOn(console, 'error').mockImplementation((line: string) => {
    lines.push(line);
  });
  const event = {
    kind: 'allowlisted' as const,
    key: 'GET /esbuild-wasm',
    name: 'esbuild-wasm',
    message: 'registry lock lane: allowlisted live read GET /esbuild-wasm',
    at: Date.now(),
  };
  let failed: boolean;
  try {
    failed = printRegistryEvents([{ event, tests: ['packages/x/tests/a.test.ts'] }]);
  } finally {
    err.mockRestore();
  }
  expect(failed).toBe(true);
  expect(lines.join('\n')).toMatch(
    /1 allowlisted read\(s\) with no subject[\s\S]*GET \/esbuild-wasm[\s\S]*during: packages\/x\/tests\/a\.test\.ts/,
  );
});
