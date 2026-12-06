import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { IncompleteDataError, MissingError, createClient } from './github.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { githubSource } from './source.mjs';

// The network is the one boundary faked here: a scripted GitHub that answers by path.
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
type Script = (path: string, n: number) => Reply;

function github(script: Script, quota = { remaining: 5000 }) {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const reply = (r: Reply) => {
    const headers = new Map(Object.entries(r.headers ?? {}));
    return {
      status: r.status,
      headers: { get: (k: string) => headers.get(k) ?? null },
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null)),
    };
  };
  const fetch = async (url: string) => {
    const path = url.replace('https://api.test', '');
    // free in GitHub's accounting: not a call
    if (path === '/rate_limit')
      return reply({
        status: 200,
        body: { resources: { core: { remaining: quota.remaining, limit: 5000, reset: 1 } } },
      });
    calls.push(path);
    quota.remaining--;
    const n = (counts.get(path) ?? 0) + 1;
    counts.set(path, n);
    const r = script(path, n);
    return reply({
      ...r,
      headers: { 'x-ratelimit-remaining': String(quota.remaining), ...r.headers },
    });
  };
  const slept: number[] = [];
  const cacheDir = mkdtempSync(join(tmpdir(), 'ci-report-'));
  const client = (extra: Record<string, unknown> = {}) =>
    createClient({
      apiUrl: 'https://api.test',
      token: 't',
      cacheDir,
      scope: 'w1',
      fetch,
      sleep: async (ms: number) => {
        slept.push(ms);
      },
      ...extra,
    });
  return { client, calls, slept, quota };
}

const items = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
const page = (p: string) => Number(/[?&]page=(\d+)/.exec(p)?.[1]);

describe('pagination', () => {
  it('collects every page against total_count and serves a re-read from the snapshot', async () => {
    const g = github((p) => ({
      status: 200,
      body: { total_count: 150, jobs: page(p) === 1 ? items(0, 100) : items(100, 50) },
    }));
    const all = await g.client().list('/x', 'jobs');
    expect(all).toHaveLength(150);
    const before = g.calls.length;
    const again = g.client();
    expect(await again.list('/x', 'jobs')).toHaveLength(150);
    expect(g.calls.length).toBe(before);
    expect(again.fingerprint()).toMatch(/^[0-9a-f]{16}$/);
  });

  it('a page that comes back short of total_count is loud, not a shorter list', async () => {
    const g = github((p) => ({
      status: 200,
      body: { total_count: 150, jobs: page(p) === 1 ? items(0, 100) : [] },
    }));
    await expect(g.client().list('/x', 'jobs')).rejects.toBeInstanceOf(IncompleteDataError);
  });

  it('total_count moving between pages is loud', async () => {
    const g = github((p) => ({
      status: 200,
      body: {
        total_count: page(p) === 1 ? 150 : 149,
        jobs: page(p) === 1 ? items(0, 100) : items(100, 49),
      },
    }));
    await expect(g.client().list('/x', 'jobs')).rejects.toThrow(/total_count moved/);
  });

  it('duplicates across pages leave fewer unique items than total_count: loud', async () => {
    const g = github((p) => ({
      status: 200,
      body: { total_count: 101, jobs: page(p) === 1 ? items(0, 100) : items(99, 1) },
    }));
    await expect(g.client().list('/x', 'jobs')).rejects.toBeInstanceOf(IncompleteDataError);
  });

  it('a short page that still links next is loud (list without total_count)', async () => {
    const g = github(() => ({
      status: 200,
      body: items(0, 40),
      headers: { link: '<https://api.test/x?page=2>; rel="next"' },
    }));
    await expect(g.client().list('/x')).rejects.toThrow(/links next/);
  });

  it('runs: a filter at the API’s 1000-result cap is split until each half is under it', async () => {
    const g = github((p) => {
      const created = decodeURIComponent(/created=([^&]+)/.exec(p)?.[1] ?? '');
      const whole = created === '2026-11-01T00:00:00Z..2026-11-03T00:00:00Z';
      const total = whole ? 1000 : 2;
      const first = created.startsWith('2026-11-01') ? 1 : 3;
      const run = (id: number) => ({
        id,
        name: 'CI',
        event: 'push',
        head_sha: 's',
        head_branch: 'main',
        created_at: created.slice(0, 20),
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      });
      return {
        status: 200,
        body: { total_count: total, workflow_runs: whole ? [] : [run(first), run(first + 1)] },
      };
    });
    const runs = await githubSource(g.client(), 'o/r').runs(
      '2026-11-01T00:00:00Z',
      '2026-11-03T00:00:00Z',
    );
    expect(runs.map((r: { id: number }) => r.id)).toEqual([1, 2, 3, 4]);
  });

  it('runs: each listed workflow is read, none dropped (the sentry reads CI and nightly)', async () => {
    const g = github((p) => ({
      status: 200,
      body: {
        total_count: 1,
        workflow_runs: [{ id: p.includes('/nightly.yml/') ? 2 : 1, name: 'x', event: 'push' }],
      },
    }));
    const runs = await githubSource(g.client(), 'o/r', {
      workflows: ['ci.yml', 'nightly.yml'],
    }).runs('2026-11-01T00:00:00Z', '2026-11-03T00:00:00Z');
    expect(runs.map((r: { id: number }) => r.id)).toEqual([1, 2]);
  });
});

describe('rate limits and server errors', () => {
  it('secondary limit: waits retry-after, then reads', async () => {
    const g = github((_p, n) =>
      n === 1 ? { status: 403, headers: { 'retry-after': '7' } } : { status: 200, body: { ok: 1 } },
    );
    expect(JSON.parse((await g.client().get('/y')).body)).toEqual({ ok: 1 });
    expect(g.slept).toEqual([7000]);
  });

  it('primary limit exhausted past --max-wait: no report, never a partial one', async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 3600);
    const g = github(() => ({
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset },
    }));
    await expect(g.client({ maxWaitMs: 60_000 }).get('/y')).rejects.toThrow(/rate limited/);
  });

  it('403 without a rate-limit sign (no access) is loud at once', async () => {
    const g = github(() => ({ status: 403 }));
    await expect(g.client().get('/y')).rejects.toThrow(/not retryable/);
    expect(g.calls).toHaveLength(1);
  });

  it('a 5xx retries with back-off; a persistent one is loud', async () => {
    const flaky = github((_p, n) => (n < 3 ? { status: 502 } : { status: 200, body: [] }));
    expect((await flaky.client().get('/z')).body).toBe('[]');
    const dead = github(() => ({ status: 500, body: { message: 'Server Error' } }));
    await expect(dead.client().get('/z')).rejects.toBeInstanceOf(IncompleteDataError);
    expect(dead.calls).toHaveLength(5);
  });

  it('a network error retries, then is loud', async () => {
    const g = github(() => {
      throw new Error('ECONNRESET');
    });
    await expect(g.client().get('/n')).rejects.toBeInstanceOf(IncompleteDataError);
  });
});

describe('snapshot and the shared token', () => {
  it('a finished resource is never re-read, even on --refresh; a list that changes is re-read per window and on --refresh', async () => {
    const g = github(() => ({ status: 200, body: { total_count: 1, jobs: [{ id: 1 }] } }));
    await g.client().list('/fixed', 'jobs');
    await g.client().list('/moving', 'jobs', { volatile: true });
    expect(g.calls).toHaveLength(2);
    await g.client({ refresh: true }).list('/fixed', 'jobs');
    expect(g.calls).toHaveLength(2);
    await g.client({ refresh: true }).list('/moving', 'jobs', { volatile: true });
    expect(g.calls).toHaveLength(3);
    // another window never reuses this window's lists
    await g.client({ scope: 'w2' }).list('/moving', 'jobs', { volatile: true });
    expect(g.calls).toHaveLength(4);
    await g.client({ scope: 'w2' }).list('/fixed', 'jobs');
    expect(g.calls).toHaveLength(4);
  });

  it('at or under the quota floor no request is sent; a rerun after reset resumes from the snapshot', async () => {
    const g = github(() => ({ status: 200, body: { ok: 1 } }), { remaining: 1002 });
    const c = g.client({ quotaFloor: 1000 });
    await c.get('/a');
    await c.get('/b'); // the response says 1000 left
    await expect(c.get('/c')).rejects.toThrow(/quota 1000 ≤ floor 1000/);
    expect(g.calls).toEqual(['/a', '/b']);
    await expect(g.client({ quotaFloor: 1000 }).get('/c')).rejects.toBeInstanceOf(
      IncompleteDataError,
    );
    expect(g.calls).toHaveLength(2);
    g.quota.remaining = 5000; // reset
    const again = g.client({ quotaFloor: 1000 });
    await again.get('/a');
    await again.get('/b');
    await again.get('/c');
    expect(g.calls).toEqual(['/a', '/b', '/c']);
  });

  it('an exhausted token stops at once: no sleep until its reset', async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 600);
    const g = github(() => ({
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset },
    }));
    await expect(g.client().get('/y')).rejects.toThrow(/quota 0 ≤ floor 1000/);
    expect(g.slept).toEqual([]);
  });

  it('concurrent requests reserve quota: six at once with one call above the floor send one', async () => {
    const g = github(() => ({ status: 200, body: { ok: 1 } }), { remaining: 1001 });
    const c = g.client({ quotaFloor: 1000 });
    const got = await Promise.allSettled(['/1', '/2', '/3', '/4', '/5', '/6'].map((p) => c.get(p)));
    expect(got.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(g.calls).toHaveLength(1);
  });

  it('a newer quota hour keeps the requests still in flight reserved', async () => {
    // replies held until released: /1 answers first, from a new hour, while /2 and /3 are out
    const sent: string[] = [];
    const held: Array<() => void> = [];
    const fetch = (url: string) => {
      const path = url.replace('https://api.test', '');
      const remaining = path === '/rate_limit' ? 1003 : 1003 - sent.push(path);
      const res = {
        status: 200,
        headers: {
          get: (k: string) =>
            k === 'x-ratelimit-remaining'
              ? String(remaining)
              : k === 'x-ratelimit-reset'
                ? '2'
                : null,
        },
        text: async () =>
          path === '/rate_limit'
            ? JSON.stringify({ resources: { core: { remaining: 1003, reset: 1 } } })
            : '{}',
      };
      if (!['/1', '/2', '/3'].includes(path)) return Promise.resolve(res);
      return new Promise<typeof res>((r) => held.push(() => r(res)));
    };
    const c = github(() => ({ status: 200 })).client({ quotaFloor: 1000, fetch });
    const out = ['/1', '/2', '/3'].map((p) => c.get(p));
    await new Promise((r) => setTimeout(r, 0));
    held.shift()?.(); // /1: 1002 left in a new hour, two requests still out
    await out[0];
    await expect(c.get('/4')).rejects.toThrow(/floor/);
    expect(sent).toEqual(['/1', '/2', '/3']);
    for (const h of held) h();
    await Promise.all(out.slice(1));
  });

  it('a body that drops after the headers retries, then is incomplete data', async () => {
    const g = github(() => ({ status: 200, body: {} }));
    let n = 0;
    const fetch = async (url: string) => ({
      status: 200,
      headers: { get: () => null },
      text: async () => {
        if (url.endsWith('/rate_limit'))
          return JSON.stringify({ resources: { core: { remaining: 5000, reset: 1 } } });
        n++;
        throw new TypeError('terminated');
      },
    });
    await expect(g.client({ fetch }).get('/b')).rejects.toBeInstanceOf(IncompleteDataError);
    expect(n).toBe(5);
  });

  it('secondary limit without retry-after: waits ≥ 1 min, growing, then reads', async () => {
    const g = github((_p, n) =>
      n < 3
        ? { status: 403, body: { message: 'You have exceeded a secondary rate limit.' } }
        : { status: 200, body: { ok: 1 } },
    );
    expect(JSON.parse((await g.client().get('/s')).body)).toEqual({ ok: 1 });
    expect(g.slept).toEqual([60_000, 120_000]);
  });
});

describe("main's activity log", () => {
  it('follows the `after` cursor newest-first, stops at the first update before `since`; snapshot and --refresh like any list', async () => {
    const u = (n: number) => ({
      before: `s${n - 1}`,
      after: `s${n}`,
      timestamp: `2026-12-0${n}T00:00:00Z`,
      activity_type: 'pr_merge',
    });
    const next = (c: string) => ({
      link: `<https://api.test/repositories/1/activity?ref=refs%2Fheads%2Fmain&per_page=100&after=${c}>; rel="next"`,
    });
    const g = github((p) => {
      if (p.includes('after=C2')) return { status: 200, body: [u(2), u(1)], headers: next('C3') };
      if (p.endsWith('per_page=100'))
        return { status: 200, body: [u(4), u(3)], headers: next('C2') };
      throw new Error(`unexpected ${p}`); // past since, or a cursor never served
    });
    const read = (c: ReturnType<typeof g.client>) =>
      githubSource(c, 'o/r').mainLog('2026-12-03T00:00:00Z');
    const want = [
      { before: 's3', after: 's4', at: '2026-12-04T00:00:00Z', type: 'pr_merge' },
      { before: 's2', after: 's3', at: '2026-12-03T00:00:00Z', type: 'pr_merge' },
      { before: 's1', after: 's2', at: '2026-12-02T00:00:00Z', type: 'pr_merge' },
    ];
    expect(await read(g.client())).toEqual(want);
    expect(g.calls).toEqual([
      '/repos/o/r/activity?ref=refs%2Fheads%2Fmain&per_page=100',
      '/repos/o/r/activity?ref=refs%2Fheads%2Fmain&per_page=100&after=C2',
    ]);
    expect(await read(g.client())).toEqual(want);
    expect(g.calls).toHaveLength(2);
    await read(g.client({ refresh: true }));
    expect(g.calls).toHaveLength(4);
  });
});

describe('missing resources', () => {
  it('pulls: closed PRs too — a queue candidate of a merged PR names its branch (flake-sentry)', async () => {
    const pr = (number: number, state: string) => ({
      number,
      state,
      base: { ref: 'main' },
      head: { ref: `b${number}`, sha: `s${number}` },
      created_at: 'x',
      closed_at: state === 'closed' ? 'y' : null,
      merged_at: state === 'closed' ? 'y' : null,
      merge_commit_sha: null,
    });
    const g = github((p) => ({
      status: 200,
      body: /[?&]state=all(&|$)/.test(p) ? [pr(5, 'closed'), pr(6, 'open')] : [pr(6, 'open')],
    }));
    const pulls = await githubSource(g.client(), 'o/r').pulls();
    expect(pulls.map((p: { number: number; head_ref: string }) => [p.number, p.head_ref])).toEqual([
      [5, 'b5'],
      [6, 'b6'],
    ]);
  });

  it('two files of a PR with one content (one blob sha) are two files, not one', async () => {
    const g = github(() => ({
      status: 200,
      body: [
        { filename: 'tests/fixtures/a/x.test.ts', sha: 'b1', patch: '+a' },
        { filename: 'tests/fixtures/b/x.test.ts', sha: 'b1', patch: '+a' },
      ],
    }));
    const files = await githubSource(g.client(), 'o/r').pullFiles({ number: 7, merged_at: 'x' });
    expect(files?.map((f: { filename: string }) => f.filename)).toEqual([
      'tests/fixtures/a/x.test.ts',
      'tests/fixtures/b/x.test.ts',
    ]);
  });

  it('a run whose jobs were deleted reads as null (missing), not as no jobs; the 404 stays in the snapshot', async () => {
    const g = github(() => ({ status: 404, body: { message: 'Not Found' } }));
    const source = githubSource(g.client(), 'o/r');
    expect(await source.jobs({ id: 42, run_attempt: 1 })).toBeNull();
    expect(await githubSource(g.client(), 'o/r').jobs({ id: 42, run_attempt: 1 })).toBeNull();
    expect(g.calls).toHaveLength(1);
    await expect(
      g.client().get('/repos/o/r/actions/runs/42/attempts/1/jobs?per_page=100&page=1'),
    ).rejects.toBeInstanceOf(MissingError);
  });

  it("a run's jobs are read attempt by attempt; one attempt gone makes the whole run missing", async () => {
    const job = (id: number, n: number) => ({
      id,
      name: 'CI gate',
      run_attempt: n,
      status: 'completed',
      conclusion: 'success',
      created_at: 'x',
      started_at: 'x',
      completed_at: 'x',
      runner_name: '',
    });
    const ok = github((p) => {
      const n = Number(/attempts\/(\d+)/.exec(p)?.[1]);
      return { status: 200, body: { total_count: 1, jobs: [job(n * 10, n)] } };
    });
    const jobs = await githubSource(ok.client(), 'o/r').jobs({ id: 9, run_attempt: 3 });
    expect(jobs.map((j: { id: number; runner_name: null }) => [j.id, j.runner_name])).toEqual([
      [10, null],
      [20, null],
      [30, null],
    ]);
    const gone = github((p) =>
      /attempts\/2\//.test(p)
        ? { status: 404 }
        : { status: 200, body: { total_count: 1, jobs: [job(1, 1)] } },
    );
    expect(await githubSource(gone.client(), 'o/r').jobs({ id: 9, run_attempt: 2 })).toBeNull();
  });

  it('an expired log reads as null', async () => {
    const g = github(() => ({ status: 410 }));
    expect(await githubSource(g.client(), 'o/r').log(7)).toBeNull();
  });
});
