import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import { vitestShardErrors } from './run-vitest-shard.mjs';

// Real vitest over a fixture lane: list --filesOnly → LPT plan → run the shard's files → report.
const RUN = fileURLToPath(new URL('./run-vitest-shard.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('./fixtures/vitest', import.meta.url));

type Report = {
  lane: string;
  shard: number;
  total: number;
  listed: string[];
  executed: string[];
  tests: number;
  durations: Record<string, number>;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function runShard(spec: string, env: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'run-vitest-shard-'));
  dirs.push(cwd);
  // The parent vitest's worker vars would make the child believe it runs inside a worker.
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'NODE_OPTIONS'),
  );
  const r = spawnSync(
    process.execPath,
    [RUN, 'fixture', spec, '--root', ROOT, '--config', join(ROOT, 'vitest.config.mjs')],
    { cwd, encoding: 'utf8', env: { ...base, ...env } },
  );
  const i = spec.split('/')[0];
  let report: Report | undefined;
  try {
    report = JSON.parse(readFileSync(join(cwd, 'test-ids', `fixture-${i}.json`), 'utf8'));
  } catch {}
  return { status: r.status, out: `${r.stdout}\n${r.stderr}`, report };
}

describe('run-vitest-shard over a real vitest lane', { timeout: 60_000 }, () => {
  it('two shards run every listed file once, each shard non-empty', () => {
    const [one, two] = [runShard('1/2'), runShard('2/2')];
    expect([one.status, two.status]).toEqual([0, 0]);
    const [a, b] = [one.report!, two.report!];
    expect(a.listed).toEqual(b.listed);
    expect(a.listed.map((u) => u.replace(/^\[fixture\] › .*\//, ''))).toEqual([
      'a.check.ts',
      'b.check.ts',
      'c.check.ts',
    ]);
    expect(a.executed.length).toBeGreaterThan(0);
    expect(b.executed.length).toBeGreaterThan(0);
    expect([...a.executed, ...b.executed].sort()).toEqual(a.listed);
    expect(a.tests + b.tests).toBe(5); // the skipped test is reported, not lost
    expect(Object.keys({ ...a.durations, ...b.durations }).sort()).toEqual(a.listed);
  });

  it('reds a shard the plan leaves empty', () => {
    const r = runShard('4/4'); // 3 files, 4 shards
    expect(r.status).toBe(1);
    expect(r.out).toContain('shard planned zero files');
  });

  it('reds a run that ends 0 before the test-ids reporter writes', () => {
    const r = runShard('1/1', { FIXTURE_EXIT_BEFORE_REPORT: '1' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('test-ids reporter wrote nothing');
    expect(r.report).toBeUndefined();
  });

  it('reds a failing test and still reports what ran', () => {
    const r = runShard('1/1', { FIXTURE_FAIL: '1' });
    expect(r.status).toBe(1);
    expect(r.report!.executed).toEqual(r.report!.listed);
  });
});

describe('vitestShardErrors', () => {
  it('names a planned file that did not run and a run file that was not planned', () => {
    expect(vitestShardErrors(['a', 'b'], ['a', 'c'])).toEqual([
      'planned, not run: b',
      'run, not planned: c',
    ]);
    expect(vitestShardErrors(['a'], ['a', 'a'])).toEqual(['a file was reported twice']);
    expect(vitestShardErrors([], [])).toEqual(['shard planned zero files', 'shard ran zero files']);
    expect(vitestShardErrors(['a', 'b'], ['b', 'a'])).toEqual([]);
  });
});
