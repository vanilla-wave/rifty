import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { IncompleteDataError, MissingError, createClient } from './github.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { githubActions } from './rerun.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { githubSource } from './source.mjs';

// The network is the one boundary faked here: a scripted GitHub that answers by path.
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
type Script = (path: string, n: number) => Reply | Response;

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
    if (r instanceof Response) return r;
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

/** The repo's workflows list (`GET /actions/workflows`): each run's workflow is named from it. */
const WORKFLOWS = (p: string): Reply | null =>
  /\/actions\/workflows\?/.test(p)
    ? {
        status: 200,
        body: {
          total_count: 2,
          workflows: [
            { id: 1, name: 'CI' },
            { id: 2, name: 'flake-sentry' },
          ],
        },
      }
    : null;

const items = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
const page = (p: string) => Number(/[?&]page=(\d+)/.exec(p)?.[1]);

/** V8's longest string (0x1fffffe8 chars): `Response.text()` of a longer body throws. */
const STRING_MAX = 0x1fffffe8;

/**
 * A job log of at least `chars` ASCII chars, generated chunk by chunk (never held whole): timestamped
 * 8 KiB filler lines, then `tail` lines.
 */
function streamedLog(chars: number, tail: string[]) {
  const enc = new TextEncoder();
  const filler = enc.encode(`2026-12-07T20:10:00.0000000Z ${'x'.repeat(8 * 1024)}\n`);
  const end = enc.encode(tail.map((l) => `2026-12-07T20:25:00.0000000Z ${l}\n`).join(''));
  const n = Math.ceil(chars / filler.length);
  let sent = 0;
  return {
    bytes: n * filler.length + end.length,
    served: () => sent,
    stream: () => {
      let i = 0;
      return new ReadableStream<Uint8Array>({
        pull(c) {
          const chunk = i < n ? filler : end;
          sent += chunk.length;
          c.enqueue(chunk);
          if (i++ >= n) c.close();
        },
      });
    },
  };
}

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
      const listed = WORKFLOWS(p);
      if (listed) return listed;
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
    const g = github(
      (p) =>
        WORKFLOWS(p) ?? {
          status: 200,
          body: {
            total_count: 1,
            workflow_runs: [{ id: p.includes('/nightly.yml/') ? 2 : 1, name: 'x', event: 'push' }],
          },
        },
    );
    const runs = await githubSource(g.client(), 'o/r', {
      workflows: ['ci.yml', 'nightly.yml'],
    }).runs('2026-11-01T00:00:00Z', '2026-11-03T00:00:00Z');
    expect(runs.map((r: { id: number }) => r.id)).toEqual([1, 2]);
  });
});

describe('run records', () => {
  const run = (id: number, name: string, workflow_id: number) => ({
    id,
    name,
    workflow_id,
    event: 'workflow_run',
    head_sha: 's',
    head_branch: 'main',
    created_at: '2026-12-07T19:16:51Z',
    updated_at: '2026-12-07T19:16:51Z',
    run_attempt: 1,
    status: 'queued',
    conclusion: null,
  });

  it('a run is named by its workflow, not its run-name: flake-sentry names each run after the CI run it reads', async () => {
    const g = github(
      (p) =>
        WORKFLOWS(p) ?? {
          status: 200,
          body: {
            total_count: 3,
            workflow_runs: [
              run(1, 'flake-sentry · CI run 47977871967', 2),
              run(2, 'flake-sentry · CI run 47985938117', 2),
              run(3, 'CI', 1),
            ],
          },
        },
    );
    const runs = await githubSource(g.client(), 'o/r').runs(
      '2026-12-07T00:00:00Z',
      '2026-12-08T00:00:00Z',
    );
    expect(runs.map((r: { workflow: string }) => r.workflow)).toEqual([
      'flake-sentry',
      'flake-sentry',
      'CI',
    ]);
  });

  it('[fault: poisoned-cache] a run record carries when GitHub served it (its date header), null when the reply had none', async () => {
    const list =
      (date?: string): Script =>
      (p) =>
        WORKFLOWS(p) ?? {
          status: 200,
          body: { total_count: 1, workflow_runs: [run(1, 'CI', 1)] },
          headers: date ? { date } : {},
        };
    const W = ['2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z'] as const;
    const dated = await githubSource(
      github(list('Tue, 08 Dec 2026 22:30:53 GMT')).client(),
      'o/r',
    ).runs(...W);
    expect(dated[0]).toMatchObject({
      updated_at: '2026-12-07T19:16:51Z',
      read_at: '2026-12-08T22:30:53.000Z',
    });
    const undated = await githubSource(github(list()).client(), 'o/r').runs(...W);
    expect(undated[0].read_at).toBeNull();
  });

  it("[fault: poisoned-cache] a run list read over pages carries its earliest page's date", async () => {
    const dates = [
      'Tue, 08 Dec 2026 22:30:52 GMT',
      'Tue, 08 Dec 2026 22:30:51 GMT',
      'Tue, 08 Dec 2026 22:30:53 GMT',
    ];
    const paged: Script = (p) => {
      const n = page(p);
      return (
        WORKFLOWS(p) ?? {
          status: 200,
          body: {
            total_count: 201,
            workflow_runs: Array.from({ length: n < 3 ? 100 : 1 }, (_, i) =>
              run((n - 1) * 100 + i + 1, 'CI', 1),
            ),
          },
          headers: { date: dates[n - 1] },
        }
      );
    };
    const runs = await githubSource(github(paged).client(), 'o/r').runs(
      '2026-12-07T00:00:00Z',
      '2026-12-08T00:00:00Z',
    );
    expect(runs).toHaveLength(201);
    expect(new Set(runs.map((r) => r.read_at))).toEqual(new Set(['2026-12-08T22:30:51.000Z']));
  });

  it('[fault: poisoned-cache] a job list carries when GitHub served it: its earliest attempt list, null once one had no date', async () => {
    const dates: Record<string, string | undefined> = {
      '/attempts/1/': 'Tue, 08 Dec 2026 22:30:51 GMT',
      '/attempts/2/': 'Tue, 08 Dec 2026 22:30:53 GMT',
    };
    const lists =
      (two: boolean): Script =>
      (p) => {
        const at = Object.keys(dates).find((k) => p.includes(k)) as string;
        const date = at === '/attempts/2/' && !two ? undefined : dates[at];
        return { status: 200, body: { total_count: 0, jobs: [] }, headers: date ? { date } : {} };
      };
    const run = { id: 7, run_attempt: 2, status: 'queued' };
    const both = await githubSource(github(lists(true)).client(), 'o/r').jobs(run);
    expect(both.served).toBe('2026-12-08T22:30:51.000Z');
    const one = await githubSource(github(lists(false)).client(), 'o/r').jobs(run);
    expect(one.served).toBeNull();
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
                ? '3601' // the next hour: /rate_limit said 1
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

  it('[fault: quota-perm-fail] a reply from a quota hour already over never lowers the new hour’s count', async () => {
    // 2026-12-08: a request sent before the hour turned, answered after a new-hour reply, set the
    // count to the old hour's last figure; the run stopped at «1000 ≤ floor» with 3776 left.
    // Resets as GitHub reports them: one hour's differs by 1 s between replies and /rate_limit.
    const OLD = 1_796_706_555;
    const NEW = OLD + 3600;
    const held: Array<() => void> = [];
    const sent: string[] = [];
    const answer = (left: number, reset: number) => ({
      status: 200,
      headers: {
        get: (k: string) =>
          k === 'x-ratelimit-remaining'
            ? String(left)
            : k === 'x-ratelimit-reset'
              ? String(reset)
              : null,
      },
      text: async () => '{}',
    });
    const fetch = (url: string) => {
      const path = url.replace('https://api.test', '');
      if (path === '/rate_limit')
        return Promise.resolve({
          ...answer(0, 0),
          text: async () =>
            JSON.stringify({ resources: { core: { remaining: 1500, reset: OLD } } }),
        });
      sent.push(path);
      if (path === '/late') return new Promise((r) => held.push(() => r(answer(990, OLD))));
      if (path === '/new') return Promise.resolve(answer(4999, NEW - 1));
      return Promise.resolve(answer(4990, NEW));
    };
    const c = github(() => ({ status: 200 })).client({ quotaFloor: 1000, fetch });
    const late = c.get('/late'); // sent in the old hour, its reply held
    await c.get('/new'); // the hour turned: 4999 left
    held.shift()?.(); // the old hour's reply lands now: 990 left back then
    await late;
    await c.get('/after');
    expect(sent).toEqual(['/late', '/new', '/after']);
  });

  /** A GitHub whose replies carry the given quota headers; `/late` is held until released. */
  function quotaGitHub(
    rateLimit: { remaining: number; reset: number },
    reply: (path: string) => [left: number, reset: number],
  ) {
    const held: Array<() => void> = [];
    const sent: string[] = [];
    const answer = ([left, reset]: [number, number], body = '{}') => ({
      status: 200,
      headers: {
        get: (k: string) =>
          k === 'x-ratelimit-remaining'
            ? String(left)
            : k === 'x-ratelimit-reset'
              ? String(reset)
              : null,
      },
      text: async () => body,
    });
    const fetch = (url: string) => {
      const path = url.replace('https://api.test', '');
      if (path === '/rate_limit')
        return Promise.resolve(answer([0, 0], JSON.stringify({ resources: { core: rateLimit } })));
      sent.push(path);
      const res = answer(reply(path));
      if (path === '/late') return new Promise<typeof res>((r) => held.push(() => r(res)));
      return Promise.resolve(res);
    };
    const c = github(() => ({ status: 200 })).client({ quotaFloor: 1000, fetch });
    return { c, sent, release: () => held.shift()?.() };
  }

  it('[fault: quota-perm-fail] a reply from an hour already over gives back the reservation the new hour held for it', async () => {
    // the new hour's 1001, less the old request still out, read 1000: one call short for good
    const OLD = 1_796_706_555;
    const g = quotaGitHub({ remaining: 1500, reset: OLD }, (p) =>
      p === '/late' ? [990, OLD] : p === '/new' ? [1001, OLD + 3600] : [1000, OLD + 3600],
    );
    const late = g.c.get('/late');
    await g.c.get('/new');
    g.release();
    await late;
    await g.c.get('/after'); // GitHub has 1001 left: one call above the floor
    expect(g.sent).toEqual(['/late', '/new', '/after']);
    await expect(g.c.get('/more')).rejects.toThrow(/quota 1000 ≤ floor 1000/);
  });

  it('[fault: quota-perm-fail] a reply of the same hour whose reset reads 1 s off still lowers the count', async () => {
    // seen 2026-12-08: replies said 06:09:14, /rate_limit 06:09:15 — one hour, not an older one
    const R = 1_796_710_155;
    const g = quotaGitHub({ remaining: 1500, reset: R }, () => [1000, R - 1]);
    await g.c.get('/a'); // other agents on the token spent the rest: 1000 left
    await expect(g.c.get('/b')).rejects.toThrow(/quota 1000 ≤ floor 1000/);
    expect(g.sent).toEqual(['/a']);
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

  it("a job log past Node's string limit is read whole: its failing id and assertion found", async () => {
    // job 146935919968 (PR run 47906797846): 1 017 072 814 bytes; one string of it cannot exist
    const big = streamedLog(STRING_MAX + 1, [
      ' FAIL  tools/x.test.ts > big > red',
      'AssertionError: expected 1 to be 2',
    ]);
    const g = github((p) =>
      p.endsWith('/logs')
        ? new Response(big.stream(), {
            status: 200,
            headers: { 'content-length': String(big.bytes) },
          })
        : { status: 404 },
    );
    const digest = await githubSource(g.client(), 'o/r').log(7);
    expect(digest.failed).toEqual(['tools/x.test.ts > big > red']);
    expect(digest.assertions).toEqual({
      'tools/x.test.ts > big > red': 'AssertionError: expected 1 to be 2',
    });
    expect(big.served()).toBeGreaterThan(STRING_MAX);
  }, 120_000);

  it('[fault: unbounded-read] rerun reads a job log past the string limit the same way', async () => {
    const big = streamedLog(STRING_MAX + 1, [' FAIL  tools/x.test.ts > big > red']);
    const fetch = async () => new Response(big.stream(), { status: 200 });
    const gh = githubActions({ apiUrl: 'https://api.test', token: 't', repo: 'o/r', fetch });
    expect((await gh.log(7)).failed).toEqual(['tools/x.test.ts > big > red']);
  }, 120_000);

  const RED = ['2026-12-07T20:25:00.0000000Z  FAIL  tools/x.test.ts > red', 'Error: boom', ''].join(
    '\n',
  );
  const bytes = (t: string) => new TextEncoder().encode(t);
  const logs = (r: (n: number) => Response) =>
    github((p, n) => (p.endsWith('/logs') ? r(n) : { status: 404 }));

  it('[fault: corrupt-input] a log body short of its content-length is a failed try, never a digest of the part', async () => {
    const whole = bytes(RED);
    // try 1 ends cleanly after the first 20 bytes (no FAIL line yet): a digest of it would be empty
    const g = logs(
      (n) =>
        new Response(n === 1 ? whole.slice(0, 20) : whole, {
          status: 200,
          headers: { 'content-length': String(whole.length) },
        }),
    );
    const digest = await githubSource(g.client(), 'o/r').log(7);
    expect(digest.failed).toEqual(['tools/x.test.ts > red']);
    expect(g.calls.filter((c) => c.endsWith('/logs'))).toHaveLength(2);
    // always short: loud, and nothing cached — the next client asks the network again
    const short = logs(
      () =>
        new Response(whole.slice(0, 20), {
          status: 200,
          headers: { 'content-length': String(whole.length) },
        }),
    );
    await expect(githubSource(short.client(), 'o/r').log(7)).rejects.toThrow(
      /body ended at 20 of \d+ bytes/,
    );
    await expect(githubSource(short.client(), 'o/r').log(7)).rejects.toBeInstanceOf(
      IncompleteDataError,
    );
    expect(short.calls.filter((c) => c.endsWith('/logs'))).toHaveLength(10);
    // `identity` is no encoding: the length still binds
    const identity = logs(
      () =>
        new Response(whole.slice(0, 20), {
          status: 200,
          headers: { 'content-length': String(whole.length), 'content-encoding': 'identity' },
        }),
    );
    await expect(githubSource(identity.client(), 'o/r').log(7)).rejects.toThrow(
      /body ended at 20 of \d+ bytes/,
    );
  });

  it('[fault: corrupt-input] rerun: a log body short of its content-length is loud, never fewer ids', async () => {
    const whole = bytes(RED);
    const fetch = async () =>
      new Response(whole.slice(0, 20), {
        status: 200,
        headers: { 'content-length': String(whole.length) },
      });
    const gh = githubActions({ apiUrl: 'https://api.test', token: 't', repo: 'o/r', fetch });
    await expect(gh.log(7)).rejects.toThrow(/body ended at 20 of \d+ bytes/);
  });

  it('[fault: corrupt-input] a 200 log without a body is a failed try, never «no failing id»', async () => {
    const g = github((p) => (p.endsWith('/logs') ? { status: 200, body: RED } : { status: 404 }));
    await expect(githubSource(g.client(), 'o/r').log(7)).rejects.toBeInstanceOf(
      IncompleteDataError,
    );
    await expect(githubSource(g.client(), 'o/r').log(7)).rejects.toThrow(/without a body/);
    expect(g.calls.filter((c) => c.endsWith('/logs'))).toHaveLength(10);
  });

  it('[fault: poisoned-cache] a digest kept under another reader version is never served: re-read', async () => {
    const g = logs(() => new Response(bytes(RED), { status: 200 }));
    const read = (tag: string) => async (res: Response) => ({ tag, text: await res.text() });
    expect(await g.client().reduce('/repos/o/r/actions/jobs/7/logs', 'v1', read('v1'))).toEqual({
      tag: 'v1',
      text: RED,
    });
    // same snapshot dir, rules changed: the network is asked again, the new rules' value returned
    expect(await g.client().reduce('/repos/o/r/actions/jobs/7/logs', 'v2', read('v2'))).toEqual({
      tag: 'v2',
      text: RED,
    });
    expect(g.calls).toHaveLength(2);
    // and the old version's entry is still its own (a snapshot hit, no request)
    expect((await g.client().reduce('/repos/o/r/actions/jobs/7/logs', 'v1', read('x'))).tag).toBe(
      'v1',
    );
    expect(g.calls).toHaveLength(2);
  });

  it('[fault: corrupt-input] a log stream that errors mid-way is a failed try, then read whole', async () => {
    const whole = bytes(RED);
    const g = logs(
      (n) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(whole.slice(0, 20));
              if (n === 1) c.error(new Error('socket hang up'));
              else {
                c.enqueue(whole.slice(20));
                c.close();
              }
            },
          }),
          { status: 200 },
        ),
    );
    const digest = await githubSource(g.client(), 'o/r').log(7);
    expect(digest).toEqual({
      failed: ['tools/x.test.ts > red'],
      flaky: [],
      outage: null,
      assertions: { 'tools/x.test.ts > red': 'Error: boom' },
    });
    expect(g.calls.filter((c) => c.endsWith('/logs'))).toHaveLength(2);
  });

  it('an expired log reads as null', async () => {
    const g = github(() => ({ status: 410 }));
    expect(await githubSource(g.client(), 'o/r').log(7)).toBeNull();
  });
});
