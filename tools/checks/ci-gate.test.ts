import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error plain .mjs module without type declarations
import { TEST_ID_LANES, checkTestIds, evaluateGate } from './ci-gate.mjs';

type Report = { lane: string; shard: number; total: number; listed: string[]; executed: string[] };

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

function gate(overrides: Record<string, unknown>): string[] {
  return evaluateGate({
    code: 'true',
    changeScope: 'success',
    lint: 'success',
    build: 'success',
    unit: 'success',
    e2e: 'success',
    deploy: 'success',
    browserUnit: 'success',
    noCoi: 'success',
    draft: 'false',
    bounce: 'false',
    testIds: complete(),
    ...overrides,
  });
}

describe('CI gate reducer', () => {
  it('passes a code-affecting PR with every job green', () => {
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
        code: 'false',
        lint: 'failure',
        unit: 'skipped',
        e2e: 'skipped',
        deploy: 'skipped',
        browserUnit: 'skipped',
        noCoi: 'skipped',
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

  it('names the round, not a rerun, when change-scope died on a push to a ready PR', () => {
    const errors = gate({ code: '', changeScope: 'failure', bounce: 'true', e2e: 'skipped' });
    const classifier = errors.find((e: string) => e.startsWith('change-scope'));
    expect(classifier).toContain('returns to draft');
    expect(classifier).toContain('ready for review');
  });

  it('never advises a rerun when change-scope died', () => {
    for (const draft of ['true', 'false', ''])
      for (const bounce of ['true', 'false', ''])
        for (const lint of ['success', 'failure'])
          for (const error of gate({ code: '', changeScope: 'failure', draft, bounce, lint }))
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
    });
    expect(errors.filter((e: string) => e.includes("expected 'success'"))).toHaveLength(5);
  });

  it('rejects garbage classifier output from a successful job', () => {
    const errors = gate({ code: 'maybe' });
    expect(errors.some((e: string) => e.includes("invalid code='maybe'"))).toBe(true);
  });

  // Review rounds (draft, or a push to a ready PR) run static + node and
  // withhold the browser lanes; the gate must not read as a merge verdict (a
  // skipped or green gate would count as passed for protection).
  const heavySkipped = {
    unit: 'skipped',
    e2e: 'skipped',
    deploy: 'skipped',
    browserUnit: 'skipped',
    noCoi: 'skipped',
  };
  const browserSkipped = {
    e2e: 'skipped',
    deploy: 'skipped',
    browserUnit: 'skipped',
    noCoi: 'skipped',
  };
  // a round's node `run` shards report; browser lanes upload none
  const roundIds = complete().filter((r) => r.lane === 'node-run');

  it('fails a code-affecting draft PR: node ran, browser lanes withheld', () => {
    const errors = gate({ draft: 'true', ...browserSkipped, testIds: roundIds });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('draft');
    expect(errors[0]).toContain('ready for review');
  });

  it('fails a push to a ready PR: browser lanes withheld, back to draft', () => {
    const errors = gate({ bounce: 'true', ...browserSkipped, testIds: roundIds });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('ready PR');
    expect(errors[0]).toContain('draft');
  });

  it('fails a round whose node lane was withheld, failed or whose browser lanes ran', () => {
    for (const round of [{ draft: 'true' }, { bounce: 'true' }]) {
      expect(
        gate({ ...round, ...heavySkipped }).some((e) => e.includes('unit-and-conformance')),
      ).toBe(true);
      expect(
        gate({ ...round, ...browserSkipped, unit: 'failure', testIds: roundIds }),
      ).toHaveLength(2);
      expect(gate(round).filter((e: string) => e.includes("expected 'skipped'"))).toHaveLength(4);
    }
  });

  it("fails a round whose node `run` shards lost a file; browser lanes' ids are not asked", () => {
    const lost = roundIds.map((r, i) => (i === 0 ? { ...r, executed: [] } : r));
    for (const round of [{ draft: 'true' }, { bounce: 'true' }]) {
      const errors = gate({ ...round, ...browserSkipped, testIds: lost });
      expect(errors.some((e: string) => e.startsWith('node-run:'))).toBe(true);
      expect(errors.some((e: string) => /^(e2e|browser-unit|no-coi|landing)/u.test(e))).toBe(false);
    }
  });

  it('passes a docs-only draft or ready push: nothing applicable was withheld', () => {
    expect(gate({ draft: 'true', code: 'false', ...heavySkipped })).toEqual([]);
    expect(gate({ bounce: 'true', code: 'false', ...heavySkipped })).toEqual([]);
  });

  it('names the dead classifier and the withheld browser lanes on a draft PR', () => {
    const errors = gate({ draft: 'true', code: '', changeScope: 'failure', ...browserSkipped });
    expect(errors).toHaveLength(2);
    const classifier = errors.find((e: string) => e.includes('change-scope'));
    expect(classifier).toBeDefined();
    // browser lanes are withheld on draft: "fails open — rerun" would mislead.
    expect(classifier).not.toContain('fails open');
    expect(classifier).not.toContain('rerun');
    expect(classifier).toContain('ready for review');
    expect(errors.some((e: string) => e.startsWith('draft PR'))).toBe(true);
  });

  it('fails open to the browser lanes when change-scope died (bounce unknown)', () => {
    expect(
      gate({ code: '', changeScope: 'failure', bounce: '', ...browserSkipped }).filter(
        (e: string) => e.includes("expected 'success'"),
      ),
    ).toHaveLength(4);
  });

  // Static stage gates the heavy lanes (ADR-0323 correction 2026-12-06): a
  // red or timed-out lint-and-typecheck leaves them skipped; the gate reads red.
  it('fails a run whose heavy lanes were withheld behind red static', () => {
    const errors = gate({ lint: 'failure', ...heavySkipped });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('lint-and-typecheck');
    expect(errors[1]).toContain('static');
  });

  it('fails a run whose static stage timed out and withheld the heavy lanes', () => {
    expect(gate({ lint: 'cancelled', ...heavySkipped }).length).toBeGreaterThan(0);
  });

  it('flags heavy lanes that ran despite red static', () => {
    const errors = gate({ lint: 'failure' });
    expect(errors.filter((e: string) => e.includes("expected 'skipped'"))).toHaveLength(5);
  });

  it('names the static stage, not a rerun, when the classifier died behind red static', () => {
    const errors = gate({ code: '', changeScope: 'failure', lint: 'failure', ...heavySkipped });
    const classifier = errors.find((e: string) => e.startsWith('change-scope'));
    expect(classifier).toContain('static');
    expect(classifier).not.toContain('rerun');
  });

  // Exhaustive: the gate is green only for the two verdicts a merge may rest on.
  it('is green only for a full green code gate or a green docs-only gate', () => {
    const results = ['success', 'failure', 'cancelled', 'skipped', ''];
    // The reducer reads a lane by equality with 'success'/'skipped': 'failure' and '' are
    // 'cancelled''s class there (3^5 lane rows, not 5^5: the run stays under a second).
    const laneResults = ['success', 'cancelled', 'skipped'];
    const testIds = complete();
    const lanes = ['unit', 'e2e', 'deploy', 'browserUnit', 'noCoi'] as const;
    let greens = 0;
    for (const code of ['true', 'false', '', 'maybe'])
      for (const draft of ['true', 'false', ''])
        for (const bounce of ['true', 'false', ''])
          for (const changeScope of results)
            for (const lint of results)
              for (const build of results)
                for (let n = 0; n < laneResults.length ** lanes.length; n++) {
                  const heavy = lanes.map(
                    (_, i) =>
                      laneResults[Math.floor(n / laneResults.length ** i) % laneResults.length],
                  );
                  const green =
                    evaluateGate({
                      code,
                      changeScope,
                      lint,
                      build,
                      ...Object.fromEntries(lanes.map((lane, i) => [lane, heavy[i]])),
                      draft,
                      bounce,
                      testIds,
                    }).length === 0;
                  const allowed =
                    changeScope === 'success' &&
                    lint === 'success' &&
                    build === 'success' &&
                    ((code === 'true' &&
                      draft !== 'true' &&
                      bounce !== 'true' &&
                      heavy.every((r) => r === 'success')) ||
                      (code === 'false' && heavy.every((r) => r === 'skipped')));
                  if (green !== allowed) {
                    throw new Error(
                      `gate ${green ? 'green' : 'red'}: ${JSON.stringify({ code, draft, bounce, changeScope, lint, build, heavy })}`,
                    );
                  }
                  if (green) greens++;
                }
    // code true × draft false/'' × bounce false/'' + code false × three drafts × three bounces
    expect(greens).toBe(13);
  });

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

  it('fails a docs-only run or a review round whose build is red', () => {
    expect(gate({ code: 'false', build: 'failure', ...heavySkipped })).toHaveLength(1);
    for (const round of [{ draft: 'true' }, { bounce: 'true' }])
      expect(
        gate({ ...round, build: 'failure', ...browserSkipped, testIds: roundIds }),
      ).toHaveLength(2);
  });

  it('treats push and merge_group (no PR payload) as non-draft', () => {
    expect(gate({ draft: '' })).toEqual([]);
    expect(gate({ draft: '', ...heavySkipped }).length).toBeGreaterThan(0);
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
