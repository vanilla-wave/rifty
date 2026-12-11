import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import {
  NODE_TEST_ID_LANES,
  TEST_ID_LANES,
  checkTestIds,
  durationNotes,
  evaluateGate,
  expectation,
  loopGapNotes,
} from './ci-gate.mjs';

type Report = {
  lane: string;
  shard: number;
  total: number;
  listed: string[];
  executed: string[];
  durations?: Record<string, number>;
};

/** Every lane in two shards over [a, b, c]: a+b in shard 1, c in shard 2. */
function complete(): Report[] {
  return (TEST_ID_LANES as string[]).flatMap((lane) => {
    const listed = [`${lane} a`, `${lane} b`, `${lane} c`];
    return [
      { lane, shard: 1, total: 2, listed, executed: listed.slice(0, 2) },
      { lane, shard: 2, total: 2, listed, executed: listed.slice(2) },
    ];
  });
}

/** Defaults: the merge queue's candidate run with every lane green (the merge verdict). */
function gate(overrides: Record<string, unknown>): string[] {
  // the static pair by event: a candidate runs `static-queue`, any other run `lint-and-typecheck`
  const queue = (overrides.event ?? 'merge_group') === 'merge_group';
  return evaluateGate({
    event: 'merge_group',
    code: 'true',
    changeScope: 'success',
    lint: queue ? 'skipped' : 'success',
    staticQueue: queue ? 'success' : 'skipped',
    build: 'success',
    unit: 'success',
    e2e: 'success',
    deploy: 'success',
    browserUnit: 'success',
    noCoi: 'success',
    browserFloor: 'success',
    proof: '',
    testIds: complete(),
    ...overrides,
  });
}

describe('CI gate reducer', () => {
  it('passes a merge-queue candidate with every job green', () => {
    expect(gate({})).toEqual([]);
  });

  it('passes a docs-only PR with heavy jobs skipped', () => {
    expect(
      gate({
        code: 'false',
        unit: 'skipped',
        e2e: 'skipped',
        deploy: 'skipped',
        browserUnit: 'skipped',
        noCoi: 'skipped',
        browserFloor: 'skipped',
      }),
    ).toEqual([]);
  });

  it('fails a docs-only PR whose heavy jobs unexpectedly ran', () => {
    expect(gate({ code: 'false' })).not.toEqual([]);
  });

  it('fails on any heavy job failure', () => {
    expect(gate({ e2e: 'failure' })).not.toEqual([]);
    expect(gate({ unit: 'cancelled' })).not.toEqual([]);
  });

  it('fails on lint failure regardless of classification', () => {
    expect(
      gate({
        event: 'push',
        code: 'false',
        lint: 'failure',
        unit: 'skipped',
        e2e: 'skipped',
        deploy: 'skipped',
        browserUnit: 'skipped',
        noCoi: 'skipped',
        browserFloor: 'skipped',
      }),
    ).not.toEqual([]);
  });

  // false-fallback fault row: classifier death must degrade to the full suite,
  // never let heavy coverage silently skip (ADR-0323 §2/§4).
  it('names only the dead classifier when heavy jobs failed open and ran green', () => {
    const errors = gate({ code: '', changeScope: 'failure' });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('change-scope');
    expect(errors[0]).toContain('fails open');
    expect(errors[0]).not.toContain('invalid');
    // a red is read, never re-run (flake-incidents): the advice routes there
    expect(errors[0]).toContain('docs/process/rules/flake-incidents.md');
  });

  it('never advises a rerun when change-scope died', () => {
    for (const event of ['pull_request', 'merge_group', 'push', ''])
      for (const lint of ['success', 'failure'])
        for (const error of gate({ event, code: '', changeScope: 'failure', lint }))
          expect(error).not.toMatch(/re-?run/u);
  });

  it('rejects skipped heavy jobs when the classifier died', () => {
    const errors = gate({
      code: '',
      changeScope: 'failure',
      unit: 'skipped',
      e2e: 'skipped',
      deploy: 'skipped',
      browserUnit: 'skipped',
      noCoi: 'skipped',
      browserFloor: 'skipped',
    });
    expect(errors.filter((e: string) => e.includes("expected 'success'"))).toHaveLength(6);
  });

  it('rejects garbage classifier output from a successful job', () => {
    const errors = gate({ code: 'maybe' });
    expect(errors.some((e: string) => e.includes("invalid code='maybe'"))).toBe(true);
  });

  const heavySkipped = {
    unit: 'skipped',
    e2e: 'skipped',
    deploy: 'skipped',
    browserUnit: 'skipped',
    noCoi: 'skipped',
    browserFloor: 'skipped',
  };
  const browserSkipped = {
    e2e: 'skipped',
    deploy: 'skipped',
    browserUnit: 'skipped',
    noCoi: 'skipped',
    browserFloor: 'skipped',
  };
  // a PR run's node lanes report (`run`, isolate-host, host-load); browser lanes upload none
  const prIds = complete().filter((r) => (NODE_TEST_ID_LANES as string[]).includes(r.lane));
  const pr = { event: 'pull_request', ...browserSkipped, testIds: prIds };

  // A PR (draft or ready) runs static + build + node: its green gate admits it to the
  // merge queue, whose candidate runs the browser lanes (ADR-0588).
  it('passes a PR run: static + build + node green, browser lanes skipped', () => {
    expect(gate(pr)).toEqual([]);
  });

  it('fails a PR run whose node lane was withheld or failed, or whose browser lanes ran', () => {
    expect(gate({ ...pr, unit: 'skipped' })).toEqual([
      "unit-and-conformance concluded 'skipped'; expected 'success'",
    ]);
    expect(gate({ ...pr, unit: 'failure' })).toEqual([
      "unit-and-conformance concluded 'failure'; expected 'success'",
    ]);
    for (const lane of ['e2e', 'deploy', 'browserUnit', 'noCoi', 'browserFloor'])
      expect(gate({ ...pr, [lane]: 'success' })).toHaveLength(1);
  });

  it("fails a PR run whose node `run` shards lost a file; browser lanes' ids are not asked", () => {
    const lost = prIds.map((r, i) => (i === 0 ? { ...r, executed: [] } : r));
    const errors = gate({ ...pr, testIds: lost });
    expect(errors.some((e: string) => e.startsWith('node-run:'))).toBe(true);
    expect(
      errors.some((e: string) => /^(e2e|browser-unit|no-coi|browser-floor|landing)/u.test(e)),
    ).toBe(false);
  });

  it('fails a PR run whose host-load step did not report (skipped, crashed or ran zero files)', () => {
    const errors = gate({ ...pr, testIds: prIds.filter((r) => r.lane !== 'node-host-load') });
    expect(errors).toEqual([
      'node-host-load: no test-ids report — a shard never ran or did not upload',
    ]);
  });

  it('fails a PR run whose isolate-host shard is missing, empty or lost a file', () => {
    const iso = (r: Report) => r.lane === 'isolate-host';
    const cases: [string, Report[]][] = [
      ['missing', prIds.filter((r) => !(iso(r) && r.shard === 2))],
      ['empty', prIds.map((r) => (iso(r) && r.shard === 1 ? { ...r, executed: [] } : r))],
      [
        'lost a file',
        prIds.map((r) => (iso(r) && r.shard === 1 ? { ...r, executed: r.executed.slice(1) } : r)),
      ],
      ['none', prIds.filter((r) => !iso(r))],
    ];
    for (const [name, testIds] of cases)
      expect(
        gate({ ...pr, testIds }).some((e: string) => e.startsWith('isolate-host:')),
        name,
      ).toBe(true);
  });

  it('passes a docs-only PR or candidate with every heavy lane skipped', () => {
    for (const event of ['pull_request', 'merge_group', 'push'])
      expect(gate({ event, code: 'false', ...heavySkipped, testIds: [] })).toEqual([]);
  });

  it('fails open on a PR when change-scope died: node runs, browser lanes stay off', () => {
    expect(gate({ ...pr, code: '', changeScope: 'failure' })).toHaveLength(1);
    expect(
      gate({ ...pr, code: '', changeScope: 'failure', unit: 'skipped' }).some((e: string) =>
        e.startsWith('unit-and-conformance'),
      ),
    ).toBe(true);
  });

  // Every lane the candidate skipped, failed or lost is red: the queue never merges it.
  it('fails a candidate (merge_group) with any lane skipped, failed, cancelled or missing ids', () => {
    for (const lane of ['unit', 'e2e', 'deploy', 'browserUnit', 'noCoi', 'browserFloor'])
      for (const result of ['skipped', 'failure', 'cancelled', ''])
        expect(gate({ [lane]: result }).length, `${lane} ${result}`).toBeGreaterThan(0);
    for (const lane of TEST_ID_LANES as string[])
      expect(
        gate({ testIds: complete().filter((r) => r.lane !== lane) }).some((e: string) =>
          e.startsWith(`${lane}: no test-ids report`),
        ),
        lane,
      ).toBe(true);
    // a candidate run as a PR run (browser lanes off): every browser lane and its ids are red
    const asPr = gate({ ...browserSkipped, testIds: prIds });
    expect(asPr.filter((e: string) => e.endsWith("expected 'success'"))).toHaveLength(5);
    expect(asPr.filter((e: string) => e.includes(': no test-ids report'))).toHaveLength(8);
  });

  // A push to main: proven by a green merge_group run at its SHA → node + browser skipped;
  // otherwise (no proof, queue off, proof unreadable) the full gate.
  it('passes a proven push with node and browser lanes skipped', () => {
    expect(gate({ event: 'push', proof: '123', ...heavySkipped, testIds: [] })).toEqual([]);
  });

  it('fails a proven push whose static stage or build is red', () => {
    expect(
      gate({ event: 'push', proof: '123', lint: 'failure', ...heavySkipped, testIds: [] }),
    ).toEqual(["lint-and-typecheck concluded 'failure'; expected 'success'"]);
    expect(
      gate({ event: 'push', proof: '123', build: 'failure', ...heavySkipped, testIds: [] }),
    ).toEqual(["build concluded 'failure'; expected 'success'"]);
  });

  it('fails an unproven push with any lane skipped: no proof means the full gate', () => {
    expect(gate({ event: 'push' })).toEqual([]);
    for (const lane of ['unit', 'e2e', 'deploy', 'browserUnit', 'noCoi', 'browserFloor'])
      expect(gate({ event: 'push', [lane]: 'skipped' }).length, lane).toBeGreaterThan(0);
    expect(
      gate({ event: 'push', ...heavySkipped, testIds: [] }).filter((e: string) =>
        e.endsWith("expected 'success'"),
      ),
    ).toHaveLength(6);
  });

  it('honours a proof only on a classified push to main', () => {
    for (const event of ['pull_request', 'merge_group', ''])
      expect(
        gate({ event, proof: '123', ...heavySkipped, testIds: [] }).some((e: string) =>
          e.startsWith("queue proof '123'"),
        ),
        event,
      ).toBe(true);
    // a proof that names no run id (a classifier printing `null`) is no proof
    for (const proof of ['null', 'undefined', '12a', ' 7'])
      expect(
        gate({ event: 'push', proof, ...heavySkipped, testIds: [] }).some((e: string) =>
          e.startsWith(`queue proof '${proof}'`),
        ),
        proof,
      ).toBe(true);
    // a dead classifier emits none; a proof beside it is no proof: the full gate binds
    expect(
      gate({ event: 'push', proof: '123', code: '', changeScope: 'failure' }).some((e: string) =>
        e.startsWith("queue proof '123'"),
      ),
    ).toBe(true);
    expect(
      gate({ event: 'push', proof: '123', code: 'false', ...heavySkipped, testIds: [] }).some(
        (e: string) => e.startsWith("queue proof '123'"),
      ),
    ).toBe(true);
  });

  it('says on every event which lanes it expects', () => {
    expect(expectation('pull_request', '')).toContain('browser lanes run in the merge queue');
    expect(expectation('merge_group', '')).toContain('every lane');
    expect(expectation('push', '')).toContain('every lane');
    expect(expectation('push', '123')).toContain('merge_group run 123');
    expect(expectation('', '')).toContain('every lane');
    // a docs-only scope expects the heavy lanes skipped: the line says so (#595's candidate
    // 47694395572 printed "every lane" while its gate rightly expected them skipped)
    for (const event of ['pull_request', 'merge_group', 'push'])
      expect(expectation(event, '', 'false')).toContain('documentation-only');
    expect(expectation('merge_group', '', 'true')).toContain('every lane');
    expect(expectation('push', '123', 'true')).toContain('merge_group run 123');
  });

  // Static stage gates the heavy lanes (ADR-0323 correction 2026-12-06): a
  // red or timed-out lint-and-typecheck leaves them skipped; the gate reads red.
  it('fails a run whose heavy lanes were withheld behind red static', () => {
    const errors = gate({ event: 'push', lint: 'failure', ...heavySkipped });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('lint-and-typecheck');
    expect(errors[1]).toContain('static');
  });

  it('fails a run whose static stage timed out and withheld the heavy lanes', () => {
    expect(gate({ event: 'push', lint: 'cancelled', ...heavySkipped }).length).toBeGreaterThan(0);
  });

  it('flags heavy lanes that ran despite red static', () => {
    const errors = gate({ event: 'push', lint: 'failure' });
    expect(errors.filter((e: string) => e.includes("expected 'skipped'"))).toHaveLength(6);
  });

  it('names the static stage, not a rerun, when the classifier died behind red static', () => {
    const errors = gate({
      event: 'push',
      code: '',
      changeScope: 'failure',
      lint: 'failure',
      ...heavySkipped,
    });
    const classifier = errors.find((e: string) => e.startsWith('change-scope'));
    expect(classifier).toContain('static');
    expect(classifier).not.toContain('rerun');
  });

  // ADR-0323 correction 2026-12-07: a candidate's lanes do not wait for the static stage; it runs
  // beside them as `static-queue`. Each event requires its own job of the pair; the other skipped.
  it('fails a candidate whose static-queue is not green, its lanes ran: the static job named', () => {
    for (const staticQueue of ['failure', 'cancelled', 'skipped', ''])
      expect(gate({ staticQueue }), staticQueue).toEqual([
        `static-queue concluded '${staticQueue}'; expected 'success'`,
      ]);
  });

  it('fails a candidate that ran the PR static job, and a PR or push that ran static-queue', () => {
    expect(gate({ lint: 'success' })).toEqual([
      "lint-and-typecheck concluded 'success'; expected 'skipped'",
    ]);
    // every result but `skipped`: the exhaustive rows hold static-queue at its 3 classes
    for (const event of ['pull_request', 'push', ''])
      for (const staticQueue of ['success', 'failure', 'cancelled', '']) {
        const errors = gate({ event, staticQueue });
        expect(errors, `${event} ${staticQueue}`).toContain(
          `static-queue concluded '${staticQueue}'; expected 'skipped'`,
        );
      }
  });

  it('fails a PR whose static stage was skipped: its lanes are withheld, never a go', () => {
    const errors = gate({ event: 'pull_request', lint: 'skipped', unit: 'skipped' });
    expect(errors[0]).toBe("lint-and-typecheck concluded 'skipped'; expected 'success'");
    expect(errors).toContain(
      'heavy lanes withheld behind non-green static stage — fix lint-and-typecheck and push',
    );
  });

  // Exhaustive: the gate is green only for the verdicts each event may rest on (ADR-0588).
  // physical: 972 000 reducer calls (one row before static-queue) ≤ 7.1 s on EPYC 7763 (CI, 14 jobs
  // since #631 with and without the yield; 2.8 s locally); Xeon 8370C 4.2 s and 9.0 s (run
  // 47844410634, the sample max: CI ≤ 3.2× local). Now one row per event × lint result, 145 800
  // calls each: ≤ 2.7 s locally (a merge_group row, or an other event's with lint green: the rows
  // that check the full test-id list), ≈ 8.6 s at 3.2×, margin ≥ 2.3× under 20 s. A macrotask turn
  // per 243 lane rows: a sync loop never lets the row's timer fire (Vitest arms it after the body's
  // sync prefix), so the bound guards the loop's total, not one hanging reducer call.
  const results = ['success', 'failure', 'cancelled', 'skipped', ''];
  // Greens — code true: the event's lane set (+ the proven push); code false: docs-only; only
  // with the event's static pair: lint green (static-queue skipped), on merge_group the reverse.
  for (const [event, greensOn] of [
    ['pull_request', 2],
    ['merge_group', 2],
    ['push', 3],
    ['', 2],
  ] as const)
    for (const lint of results)
      it(`is green only for its event's full lane set, a docs-only scope or a proven push: '${event}', lint '${lint}'`, async () => {
        const want = lint === (event === 'merge_group' ? 'skipped' : 'success') ? greensOn : 0;
        // The reducer reads a lane, and static-queue, by equality with 'success'/'skipped':
        // 'failure' and '' are 'cancelled''s class there (3^5 lane rows, not 5^5).
        const laneResults = ['success', 'cancelled', 'skipped'];
        const testIds: Report[] = (TEST_ID_LANES as string[]).map((lane) => ({
          lane,
          shard: 1,
          total: 1,
          listed: [lane],
          executed: [lane],
        }));
        let greens = 0;
        for (const proof of ['', '7'])
          for (const code of ['true', 'false', '', 'maybe'])
            for (const changeScope of results)
              for (const staticQueue of laneResults)
                for (const build of results) {
                  await new Promise<void>((resolve) => setImmediate(resolve));
                  for (const unit of laneResults)
                    for (const e2e of laneResults)
                      for (const deploy of laneResults)
                        for (const browserUnit of laneResults)
                          for (const noCoi of laneResults)
                            for (const browserFloor of laneResults) {
                              const green =
                                evaluateGate({
                                  event,
                                  code,
                                  changeScope,
                                  lint,
                                  staticQueue,
                                  build,
                                  unit,
                                  e2e,
                                  deploy,
                                  browserUnit,
                                  noCoi,
                                  browserFloor,
                                  proof,
                                  testIds,
                                }).length === 0;
                              const allSkipped =
                                unit === 'skipped' &&
                                e2e === 'skipped' &&
                                deploy === 'skipped' &&
                                browserUnit === 'skipped' &&
                                noCoi === 'skipped' &&
                                browserFloor === 'skipped';
                              const browserSkipped =
                                e2e === 'skipped' &&
                                deploy === 'skipped' &&
                                browserUnit === 'skipped' &&
                                noCoi === 'skipped' &&
                                browserFloor === 'skipped';
                              const allSuccess =
                                unit === 'success' &&
                                e2e === 'success' &&
                                deploy === 'success' &&
                                browserUnit === 'success' &&
                                noCoi === 'success' &&
                                browserFloor === 'success';
                              const lanesOk =
                                code === 'true'
                                  ? proof
                                    ? event === 'push' && allSkipped
                                    : event === 'pull_request'
                                      ? unit === 'success' && browserSkipped
                                      : allSuccess
                                  : code === 'false' && !proof && allSkipped;
                              const allowed =
                                changeScope === 'success' &&
                                (event === 'merge_group'
                                  ? lint === 'skipped' && staticQueue === 'success'
                                  : lint === 'success' && staticQueue === 'skipped') &&
                                build === 'success' &&
                                lanesOk;
                              if (green !== allowed) {
                                throw new Error(
                                  `gate ${green ? 'green' : 'red'}: ${JSON.stringify({ event, proof, code, changeScope, lint, staticQueue, build, unit, e2e, deploy, browserUnit, noCoi, browserFloor })}`,
                                );
                              }
                              if (green) greens++;
                            }
                }
        expect(greens).toBe(want);
      }, 20_000);

  // Build job (ADR-0323 correction 2026-12-06b): heavy lanes do not wait on it; the deploy
  // lane consumes its playground-dist and does. Red, cancelled or absent build → red gate.
  it('fails a run whose build is red: deploy withheld, the other lanes ran', () => {
    const deployLanes = ['e2e-prod', 'e2e-hosted', 'landing'];
    const testIds = complete().filter((r) => !deployLanes.includes(r.lane));
    for (const build of ['failure', 'cancelled', 'skipped', '']) {
      const errors = gate({ build, deploy: 'skipped', testIds });
      expect(errors[0]).toContain(`build concluded '${build}'`);
      expect(errors[1]).toContain('e2e-deploy withheld behind non-green build');
      expect(errors.slice(2)).toEqual(
        deployLanes.map((l) => expect.stringContaining(`${l}: no test-ids`)),
      );
    }
  });

  it('flags a deploy lane that ran without a green build', () => {
    const errors = gate({ build: 'failure' });
    expect(errors.some((e: string) => e.includes("e2e-deploy concluded 'success'"))).toBe(true);
  });

  it('fails a green build whose deploy lane failed or was cancelled (missing artifact)', () => {
    expect(gate({ deploy: 'failure' })).toEqual([
      "e2e-deploy concluded 'failure'; expected 'success'",
    ]);
    expect(gate({ deploy: 'cancelled' }).length).toBeGreaterThan(0);
  });

  it('fails a docs-only run or a PR run whose build is red', () => {
    expect(gate({ code: 'false', build: 'failure', ...heavySkipped })).toHaveLength(1);
    expect(gate({ ...pr, build: 'failure' })).toHaveLength(1);
  });

  // Completeness (tools/ci/run-shard.mjs reports): a lost or doubled test reds the gate.
  it('fails a green run whose shards dropped a listed test', () => {
    const reports = complete();
    reports[1] = { ...reports[1], executed: [] };
    const errors = gate({ testIds: reports });
    expect(errors.some((e) => e.includes('executed zero tests'))).toBe(true);
    expect(errors.some((e) => e.includes('1 listed tests executed in no shard'))).toBe(true);
  });

  it('fails when one test ran in two shards', () => {
    const reports = complete();
    reports[1] = { ...reports[1], executed: [...reports[1].executed, reports[0].executed[0]] };
    expect(gate({ testIds: reports }).some((e) => e.includes('more than one shard'))).toBe(true);
  });

  it('fails when a shard never uploaded (cancelled, never started)', () => {
    const errors = gate({ testIds: complete().slice(1) });
    expect(errors.some((e) => e.includes('shard 1/2 has 0 reports'))).toBe(true);
    const lane = TEST_ID_LANES[1];
    const noLane = complete().filter((r) => r.lane !== lane);
    expect(gate({ testIds: noLane }).some((e) => e.includes(`${lane}: no test-ids report`))).toBe(
      true,
    );
  });

  it('fails when shards listed different tests or a test outside the list ran', () => {
    const reports = complete();
    reports[1] = { ...reports[1], listed: reports[1].listed.slice(1) };
    expect(gate({ testIds: reports }).some((e) => e.includes('listed different tests'))).toBe(true);
    const stray = complete();
    stray[0] = { ...stray[0], executed: [...stray[0].executed, 'renamed › old title'] };
    expect(gate({ testIds: stray }).some((e) => e.includes('not in --list'))).toBe(true);
  });

  it('fails on a lane without a gate entry, a lane listing nothing, and a stray shard', () => {
    const unknown = [
      ...complete(),
      { lane: 'new-lane', shard: 1, total: 1, listed: ['x'], executed: ['x'] },
    ];
    expect(
      gate({ testIds: unknown }).some((e) => e.includes("'new-lane' has no CI gate entry")),
    ).toBe(true);
    const empty = complete().map((r) => ({ ...r, listed: [], executed: [] }));
    expect(checkTestIds(empty).some((e: string) => e.includes('--list found zero tests'))).toBe(
      true,
    );
    const stray = [...complete(), { ...complete()[0], shard: 3 }];
    expect(checkTestIds(stray).some((e: string) => e.includes('stray shard 3/2'))).toBe(true);
  });

  it('checks completeness only when the heavy lanes had to run', () => {
    expect(gate({ code: 'false', ...heavySkipped, testIds: [] })).toEqual([]);
    expect(gate({ testIds: [] }).length).toBeGreaterThan(0);
    // classifier died: heavy lanes fail open and run — completeness still binds.
    expect(gate({ code: '', changeScope: 'failure', testIds: [] }).length).toBeGreaterThan(1);
  });
});

describe('recorded durations against the units a lane ran (notices, never red)', () => {
  /** One lane in two shards over units a, b (each with its measured seconds). */
  const lane = (seconds: Record<string, number>): Report[] => {
    const listed = ['a', 'b'];
    return [
      {
        lane: 'isolate-host',
        shard: 1,
        total: 2,
        listed,
        executed: ['a'],
        durations: { a: seconds.a ?? 0 },
      },
      {
        lane: 'isolate-host',
        shard: 2,
        total: 2,
        listed,
        executed: ['b'],
        durations: { b: seconds.b ?? 0 },
      },
    ];
  };
  const REFRESH = 'refresh: node tools/ci/shard-plan.mjs record <downloaded test-ids-* dir>';

  it('notes nothing when the record matches what ran; a lane without a record is not judged', () => {
    expect(
      durationNotes(lane({ a: 1, b: 2 }), () => JSON.stringify({ 'isolate-host': { a: 1, b: 2 } })),
    ).toEqual([]);
    expect(durationNotes(lane({ a: 1, b: 2 }), () => JSON.stringify({}))).toEqual([]);
  });

  it('notes units without a record, records no shard ran, and units past about ×1.43 and 60 s', () => {
    expect(
      durationNotes(lane({ a: 1, b: 200 }), () =>
        JSON.stringify({ 'isolate-host': { b: 90, gone: 700 } }),
      ),
    ).toEqual([
      'isolate-host: 1 units without a recorded duration: a',
      'isolate-host: 1 recorded units no shard ran: gone',
      'isolate-host: 1 units past about ×1.43 their record: b 200 s (recorded 90)',
      REFRESH,
    ]);
    const growth = (b: number, recorded: number) =>
      durationNotes(lane({ a: 1, b }), () =>
        JSON.stringify({ 'isolate-host': { a: 1, b: recorded } }),
      );
    // ratio: 1428 s is under 1000 / 0.7 (1428.6), 1429 s past it
    expect(growth(1428, 1000)).toEqual([]);
    expect(growth(1429, 1000)).toEqual([
      'isolate-host: 1 units past about ×1.43 their record: b 1429 s (recorded 1000)',
      REFRESH,
    ]);
    // 60 s floor: 160 s is past 100 / 0.7 but exactly 60 s off, 161 s is 61 s off
    expect(growth(160, 100)).toEqual([]);
    expect(growth(161, 100)).toEqual([
      'isolate-host: 1 units past about ×1.43 their record: b 161 s (recorded 100)',
      REFRESH,
    ]);
  });

  it('notes units under about 0.7 of their record and 60 s below it', () => {
    const shrink = (b: number, recorded: number) =>
      durationNotes(lane({ a: 1, b }), () =>
        JSON.stringify({ 'isolate-host': { a: 1, b: recorded } }),
      );
    // the motivating case: streams-scenario recorded 428 s, ran 274 s (0.64)
    expect(shrink(274, 428)).toEqual([
      'isolate-host: 1 units under about 0.7 of their record: b 274 s (recorded 428)',
      REFRESH,
    ]);
    // ratio: exactly 0.7 is not under it
    expect(shrink(700, 1000)).toEqual([]);
    expect(shrink(699, 1000)).toEqual([
      'isolate-host: 1 units under about 0.7 of their record: b 699 s (recorded 1000)',
      REFRESH,
    ]);
    // 60 s floor: 90 s is under 0.7 × 150 but exactly 60 s off, 89 s is 61 s off
    expect(shrink(90, 150)).toEqual([]);
    expect(shrink(89, 150)).toEqual([
      'isolate-host: 1 units under about 0.7 of their record: b 89 s (recorded 150)',
      REFRESH,
    ]);
  });

  it('judges no record "not run" for a lane with a missing shard (checkTestIds reds that)', () => {
    const one = lane({ a: 1, b: 2 }).slice(0, 1);
    expect(durationNotes(one, () => JSON.stringify({ 'isolate-host': { a: 1, b: 2 } }))).toEqual(
      [],
    );
    expect(checkTestIds(one, ['isolate-host']).length).toBeGreaterThan(0);
  });

  it("a record it cannot read is one notice, not a throw (the gate stays the reducer's)", () => {
    const ran = lane({ a: 1, b: 2 });
    expect(durationNotes(ran, () => '{')).toEqual([
      expect.stringMatching(/^recorded durations not judged: /),
    ]);
    expect(durationNotes(ran, () => JSON.stringify({ 'isolate-host': true }))).toEqual([
      expect.stringMatching(/^recorded durations not judged: /),
    ]);
    const absent = () => {
      throw new Error('ENOENT: test-durations.json');
    };
    expect(durationNotes(ran, absent)).toEqual([
      'recorded durations not judged: ENOENT: test-durations.json',
    ]);
  });
});

describe('loopGapNotes (vitest-loop-gap.ts: a worker blocked near the 60 s RPC timer)', () => {
  const shard = (loopGaps: Record<string, number> | undefined, cpu?: string) => ({
    lane: 'node-run',
    shard: 1,
    total: 2,
    listed: [],
    executed: [],
    loopGaps,
    cpu,
  });

  it('names each file over 40 s with its seconds and the shard CPU; none at or under', () => {
    expect(
      loopGapNotes([
        shard(
          { '[unit] › a.test.ts': 40, '[unit] › b.test.ts': 41.25 },
          'AMD EPYC 7763 64-Core Processor',
        ),
        shard(undefined),
        shard({ '[unit] › c.test.ts': 66 }),
      ]),
    ).toEqual([
      "node-run 1/2: [unit] › b.test.ts blocked its worker's event loop 41.25 s (CPU AMD EPYC 7763 64-Core Processor); Vitest's worker RPC fails the run at 60 s (trap vitest-worker-blocked-60s)",
      "node-run 1/2: [unit] › c.test.ts blocked its worker's event loop 66 s (CPU unknown); Vitest's worker RPC fails the run at 60 s (trap vitest-worker-blocked-60s)",
    ]);
  });
});
