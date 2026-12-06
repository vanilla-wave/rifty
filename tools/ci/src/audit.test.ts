import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { pullOf, retrySettings } from './audit.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { auditDiff } from './diff-audit.mjs';

const patch = (...lines: string[]) => ['@@ -1,4 +1,4 @@', ...lines].join('\n');
const kinds = (r: { signals: Array<{ kind: string }> }) => r.signals.map((s) => s.kind);

describe('merged-diff audit', () => {
  it('a raised test timeout with no measured line is a signal; a lowered one is not', () => {
    const raised = auditDiff(1, [
      {
        filename: 'tests/e2e/m0-boot.spec.ts',
        patch: patch('-  test.setTimeout(30_000);', '+  test.setTimeout(120_000);', ' })'),
      },
    ]);
    expect(raised.signals).toEqual([
      {
        kind: 'raised bound',
        where: '#1 tests/e2e/m0-boot.spec.ts',
        text: 'test.setTimeout(30_000); → test.setTimeout(120_000);',
      },
    ]);
    const bound = auditDiff(1, [
      {
        filename: 'a.test.ts',
        patch: patch('-  const timeout = 5000;', '+  const timeout = 9000;'),
      },
    ]);
    expect(kinds(bound)).toEqual(['raised bound']);
    const lowered = auditDiff(1, [
      { filename: 'a.test.ts', patch: patch('-  memoryLimitMb: 10,', '+  memoryLimitMb: 9,') },
    ]);
    expect(kinds(lowered)).toEqual([]);
  });

  it('a bound behind a CI flag, a fallback or Math.max is still compared', () => {
    const r = auditDiff(11, [
      {
        filename: 'packages/isolate-host/tests/a.test.ts',
        patch: patch(
          '-  test.setTimeout(process.env.CI ? 30_000 : 10_000);',
          '+  test.setTimeout(process.env.CI ? 60_000 : 10_000);',
          "-    timeoutMs: k === 'kill' ? 300 : 30_000,",
          "+    timeoutMs: k === 'kill' ? 300 : 60_000,",
          '-    timeoutMs: options.timeoutMs ?? 1_000,',
          '+    timeoutMs: options.timeoutMs ?? 5_000,',
          '-  await vi.waitFor(fn, { timeout: Math.max(5_000, n) });',
          '+  await vi.waitFor(fn, { timeout: Math.max(20_000, n) });',
          '-  const timeout = Math.max(n, 5_000);',
          '+  const timeout = Math.max(n, 10_000);',
          '-  await new Promise((r) => setTimeout(r, 100));',
          '+  await new Promise((r) => setTimeout(r, 300));',
          '-  expect(computeBudget()).toBe(1000);',
          '+  expect(computeBudget()).toBe(2000);',
          "-  it('handles // comments', { timeout: 5_000 }, async () => {",
          "+  it('handles // comments', { timeout: 50_000 }, async () => {",
          '-  { timeout: 1_000 },',
          '-  { timeout: 9_000 },',
          '+  { timeout: 9_000 },',
          '-  { timeoutMs: 1_000 },',
          '-  { timeoutMs: 5_000 },',
          '+  { timeoutMs: 4_000 },',
          "-  expect(log).toContain('timeout: 5 ms elapsed');",
          "+  expect(log).toContain('timeout: 50 ms elapsed');",
          '-  const timeout = budget.p95;',
          '+  const timeout = budget.p99;',
          '-  expect(timeout === 5_000).toBe(true);',
          '+  expect(timeout === 9_000).toBe(true);',
          "-  await page.waitForSelector('#x', { timeout: 5_000, state: 'attached' });",
          "+  await page.waitForSelector('#x', { timeout: 5_000, state: 'visible-2000' });",
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text.split(' → ')[1])).toEqual([
      'test.setTimeout(process.env.CI ? 60_000 : 10_000);',
      "timeoutMs: k === 'kill' ? 300 : 60_000,",
      'timeoutMs: options.timeoutMs ?? 5_000,',
      'await vi.waitFor(fn, { timeout: Math.max(20_000, n) });',
      'const timeout = Math.max(n, 10_000);',
      "it('handles // comments', { timeout: 50_000 }, async () => {",
    ]);
  });

  it('memoryLimitMb 9 → 10 (the bound that came back) is a signal', () => {
    const r = auditDiff(2, [
      {
        filename: 'packages/isolate-host/tests/limits.test.ts',
        patch: patch('-    memoryLimitMb: 9,', '+    memoryLimitMb: 10,'),
      },
    ]);
    expect(kinds(r)).toEqual(['raised bound']);
  });

  it('a raised bound is justified by a measured before/after line in the same diff', () => {
    const r = auditDiff(3, [
      {
        filename: 'a.test.ts',
        patch: patch('-  const timeout = 5000;', '+  const timeout = 9000;'),
      },
      {
        filename: 'docs/x.md',
        patch: patch('+work grew: before 2.1 s per run, after 4.3 s per run (new fixture)'),
      },
    ]);
    expect(kinds(r)).toEqual([]);
  });

  it('a bound raised with its comment edited is still a signal; a measured shrink does not justify it', () => {
    const r = auditDiff(8, [
      {
        filename: 'tests/e2e/m0-boot.spec.ts',
        patch: patch(
          '-  test.setTimeout(30_000);',
          '+  test.setTimeout(120_000); // cold boot, see ADR-0001',
        ),
      },
      { filename: 'docs/x.md', patch: patch('+boot before 4 s, after 2 s') },
    ]);
    expect(kinds(r)).toEqual(['raised bound']);
  });

  it("only the bound's own number counts; an app retry policy is not a runner retry", () => {
    const r = auditDiff(10, [
      {
        filename: 'packages/x/tests/a.test.ts',
        patch: patch(
          "-it('a', { timeout: 5_000, count: 1 }, async () => {",
          "+it('a', { timeout: 5_000, count: 2 }, async () => {",
          "-it('b', { retry: 0, timeout: 5_000 }, async () => {",
          "+it('b', { retry: 0, timeout: 50_000 }, async () => {",
          "-it('d', { timeout: 5_000, count: 1 }, async () => {",
          "+it('d', { timeout: 50_000, count: 2 }, async () => {",
          '+it("doesn\'t retry", { retry: 2 }, async () => {});',
          '+  const s = session({ retry: { enabled: false } });',
          '+  const t = session({ retry: false });',
          '+  retry: async (r) => ({ ...r, code: 0 }),',
          '+  throw new Error(`never echoed after retries: ${line}`);',
          '+  const fixture = `export default { workers: 1, retries: 2 }`;',
          "+it('c', { retry: 2 }, async () => {});",
          '+  retries: process.env.CI ? 2 : 0,',
        ),
      },
    ]);
    expect(r.signals.map((x: { kind: string; text: string }) => `${x.kind}: ${x.text}`)).toEqual([
      "raised bound: it('b', { retry: 0, timeout: 5_000 }, async () => { → it('b', { retry: 0, timeout: 50_000 }, async () => {",
      "raised bound: it('d', { timeout: 5_000, count: 1 }, async () => { → it('d', { timeout: 50_000, count: 2 }, async () => {",
      'retries: it("doesn\'t retry", { retry: 2 }, async () => {});',
      "retries: it('c', { retry: 2 }, async () => {});",
      'retries: retries: process.env.CI ? 2 : 0,',
    ]);
  });

  it('an added test-level retry (describe.configure, vitest options) is a signal', () => {
    const r = auditDiff(9, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          '+test.describe.configure({ retries: 2 });',
          "+it('x', { retry: 3 }, () => {});",
          "+it('parses // in titles', { retry: 1 }, () => {});",
          '+test.describe.configure({ retries: 0 });',
        ),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        patch: patch(
          '-test.describe.configure({ retries: 0 });',
          '+test.describe.configure({ retries: 2 });',
        ),
      },
    ]);
    expect(kinds(r)).toEqual(['retries', 'retries', 'retries', 'retries']);
  });

  it('code is read as JS tokens; removed and added bounds pair one to one; skip overloads by callee', () => {
    const r = auditDiff(12, [
      {
        filename: 'tests/a.test.ts',
        patch: patch(
          "-  /* don't wait forever */ const timeout = 1000;",
          "+  /* don't wait forever */ const timeout = 9000;",
          '-  test.setTimeout(1000);//old bound',
          '+  test.setTimeout(9000);//new bound',
        ),
      },
      {
        filename: 'tests/b.test.ts',
        // no pairing of {1000, 9000} → {4000, 5000} avoids growth: one raised, not zero
        patch: patch(
          '-  { deadlineMs: 1_000 },',
          '-  { deadlineMs: 9_000 },',
          '+  { deadlineMs: 4_000 },',
          '+  { deadlineMs: 5_000 },',
        ),
      },
      {
        filename: 'tests/c.spec.ts',
        patch: patch(
          "+  test.describe.skip(() => { test('works', async ({ browserName }) => {}); });",
          "+  test.skip('firefox' === browserName, 'unsupported');",
          '+  const s = `retry: ${n}`; // retry: 2',
        ),
      },
    ]);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      'raised bound #12 tests/a.test.ts',
      'raised bound #12 tests/a.test.ts',
      'raised bound #12 tests/b.test.ts',
      'added skip #12 tests/c.spec.ts',
    ]);
  });

  it('bounds: unequal pairings are unreadable, not hidden; regex literals and block comments read right', () => {
    const r = auditDiff(13, [
      {
        filename: 'tests/a.test.ts',
        patch: patch(
          '-  test.setTimeout(5_000);',
          '-  test.setTimeout(60_000);',
          '+  test.setTimeout(10_000);',
          '+  test.setTimeout(50_000);',
        ),
      },
      {
        filename: 'tests/b.test.ts',
        // a removed test's 180 s, a neighbour 30 → 60 s: which replaced which is unknown
        patch: patch(
          '-  test.setTimeout(180_000);',
          '-  test.setTimeout(30_000);',
          '+  test.setTimeout(60_000);',
        ),
      },
      {
        filename: 'tests/c.test.ts',
        patch: patch(
          "-  /'/.test(x); expect(x, { timeout: 1000 });",
          "+  /'/.test(x); expect(x, { timeout: 9000 });",
          '-   * timeout: 1000',
          '+   * timeout: 2000',
        ),
      },
    ]);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      'raised bound #13 tests/a.test.ts',
      'raised bound #13 tests/c.test.ts',
    ]);
    expect(r.unreadable).toEqual([
      '#13 tests/b.test.ts: 2 removed / 1 added `test.setTimeout(#);` pair ambiguously',
    ]);
  });

  it('skips: a flag naming CI in any spelling, a call over several lines, a skip as a value, a commented skip', () => {
    const r = auditDiff(14, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          "+  test.skip(browserName !== 'chromium' || isCI, 'x');",
          '+  it.skipIf(!crossOriginIsolated || IS_CI)("x", () => {});',
          '+  it.skipIf(!crossOriginIsolated || !!process.env.GITHUB_ACTIONS)("x", () => {});',
          '+  test.skip(',
          '+    !(await page.evaluate(() => crossOriginIsolated)),',
          "+    'needs SharedArrayBuffer; the long reason prettier wraps',",
          '+  );',
          '+  test.skip(',
          '+    !crossOriginIsolated,',
          "+    'flaky on CI',",
          '+  );',
          "+const itSab = typeof SharedArrayBuffer === 'function' ? it : it.skip;",
          '+  // test.skip() was here',
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text)).toEqual([
      "test.skip(browserName !== 'chromium' || isCI, 'x');",
      'it.skipIf(!crossOriginIsolated || IS_CI)("x", () => {});',
      'it.skipIf(!crossOriginIsolated || !!process.env.GITHUB_ACTIONS)("x", () => {});',
      'test.skip(',
    ]);
  });

  it('fail-closed: a bound change the reader cannot pair exactly is unreadable, never clean', () => {
    const r = auditDiff(15, [
      {
        filename: 'tests/a.test.ts',
        // repeated lines cancel one for one: [1000, 1000, 9000] → [1000, 9000, 9000] raises one
        patch: patch(
          '-  test.setTimeout(1000);',
          '-  test.setTimeout(1000);',
          '-  test.setTimeout(9000);',
          '+  test.setTimeout(1000);',
          '+  test.setTimeout(9000);',
          '+  test.setTimeout(9000);',
        ),
      },
      {
        filename: 'tests/b.test.ts',
        patch: patch(
          "-it('works', { timeout: 1000 }, fn);",
          "+it('works slowly', { timeout: 9000 }, fn);",
        ),
      },
      {
        filename: 'tests/c.test.ts',
        patch: patch(
          "-  if (ok) /'/.test(text); test.setTimeout(1000);",
          "+  if (ok) /'/.test(text); test.setTimeout(9000);",
        ),
      },
      {
        filename: 'tests/d.spec.ts',
        // the call as it now stands: title and body are context, the added line is in the body
        patch: patch(
          '-test(',
          '+test.skip(',
          '   "works",',
          '   () => {',
          '+    expect(crossOriginIsolated).toBe(true);',
          '   }',
          ' );',
        ),
      },
    ]);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      'raised bound #15 tests/a.test.ts',
      'added skip #15 tests/d.spec.ts',
    ]);
    expect(r.unreadable).toEqual([
      '#15 tests/b.test.ts: bound lines changed form (1 removed / 1 added)',
      "#15 tests/c.test.ts: bound line the scanner cannot read alone: if (ok) /'/.test(text); test.setTimeout(1000);",
      "#15 tests/c.test.ts: bound line the scanner cannot read alone: if (ok) /'/.test(text); test.setTimeout(9000);",
    ]);
  });

  it('a skipped declaration is unconditional whatever its title reads; an unclosed call is unjustified', () => {
    const r = auditDiff(16, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          '+  it.skip(name(crossOriginIsolated), () => {});',
          '+  test.skip(String(crossOriginIsolated), async () => {});',
          '+  test.skip(',
          '+    !crossOriginIsolated,',
          '+    [',
          "+      'a',",
          "+      'b',",
          "+      'c',",
          "+      'on CI', // past the lines read: the call never closes there",
          "+    ].join(' '),",
          '+  );',
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text)).toEqual([
      'it.skip(name(crossOriginIsolated), () => {});',
      'test.skip(String(crossOriginIsolated), async () => {});',
      'test.skip(',
    ]);
  });

  it('pairing is a true matching: no raise invented; several lines a side with a growing pairing are unreadable', () => {
    const r = auditDiff(17, [
      // greedy would report 8000 raised; 9000→8000, 3000→2000 lowers both — but 3000→8000 may be the
      // real pair (tests regrouped): which is unknown
      {
        filename: 'tests/a.test.ts',
        patch: patch(
          '-  t.setTimeout(9_000);',
          '-  t.setTimeout(3_000);',
          '+  t.setTimeout(2_000);',
          '+  t.setTimeout(8_000);',
        ),
      },
      // unequal counts, nothing grows: readable
      {
        filename: 'tests/b.test.ts',
        patch: patch(
          '-  t.setTimeout(3_000);',
          '-  t.setTimeout(2_000);',
          '+  t.setTimeout(1_000);',
        ),
      },
      // equal counts do not settle it: 5000→8000 is a possible pair
      {
        filename: 'tests/c.test.ts',
        patch: patch(
          '-  t.setTimeout(5_000);',
          '-  t.setTimeout(9_000);',
          '+  t.setTimeout(4_000);',
          '+  t.setTimeout(8_000);',
        ),
      },
      // `number` is a contextual keyword: the `/` after it divides, it opens no regex
      {
        filename: 'tests/d.test.ts',
        patch: patch(
          "-  const t = number / 2; f('/', { timeout: 1000 });",
          "+  const t = number / 2; f('/', { timeout: 9000 });",
        ),
      },
    ]);
    expect([r.signals.map((s: { where: string }) => s.where), r.unreadable]).toEqual([
      ['#17 tests/d.test.ts'],
      [
        '#17 tests/a.test.ts: 2 removed / 2 added `t.setTimeout(#);` pair ambiguously',
        '#17 tests/c.test.ts: 2 removed / 2 added `t.setTimeout(#);` pair ambiguously',
      ],
    ]);
    // regrouped under a new describe: 30 s → 60 s hidden behind 120 s → 30 s
    const g = auditDiff(17, [
      {
        filename: 'tests/e.spec.ts',
        patch: patch(
          "-test('a', async () => {",
          '-  test.setTimeout(30_000);',
          '-});',
          "-test('b', async () => {",
          '-  test.setTimeout(120_000);',
          '-});',
          "+describe('g', () => {",
          "+  test('a', async () => {",
          '+    test.setTimeout(60_000);',
          '+  });',
          "+  test('b', async () => {",
          '+    test.setTimeout(30_000);',
          '+  });',
          '+});',
        ),
      },
    ]);
    expect(g.unreadable).toEqual([
      '#17 tests/e.spec.ts: 2 removed / 2 added `test.setTimeout(#);` pair ambiguously',
    ]);
  });

  it('skips: runner/lane in any spelling; a multi-line skip changed below its first line is added', () => {
    const r = auditDiff(18, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          "+  test.skip(browserName === 'webkit' && !!process.env.RUNNER_OS, 'x');",
          "+  test.skip(browserName === 'webkit' && !!process.env.LANE_NAME, 'x');",
          "+  test.skip(browserName === 'webkit' && isNodeLane, 'x');",
          "+  test.skip(browserName === 'webkit' && ciMode, 'x');",
          '+const itx = crossOriginIsolated && !isCI ? it : it.skip;',
        ),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        patch: patch(
          '-test.skip(',
          '-  !crossOriginIsolated,',
          '+test.skip(',
          '+  !crossOriginIsolated || !!process.env.CI,',
          "   'needs COI',",
          ' );',
        ),
      },
      {
        filename: 'tests/e2e/c.spec.ts',
        // the whole call re-indented: moved, not added
        patch: patch(
          '-test.skip(',
          '-  !!process.env.CI,',
          "-  'flaky',",
          '-);',
          '+  test.skip(',
          '+    !!process.env.CI,',
          "+    'flaky',",
          '+  );',
        ),
      },
    ]);
    expect(r.signals.map((s: { where: string }) => s.where)).toEqual([
      '#18 tests/e2e/a.spec.ts',
      '#18 tests/e2e/a.spec.ts',
      '#18 tests/e2e/a.spec.ts',
      '#18 tests/e2e/a.spec.ts',
      '#18 tests/e2e/a.spec.ts',
      '#18 tests/e2e/b.spec.ts',
    ]);
  });

  it('a skip call the change touches is read even when its first line is context; moves count one for one', () => {
    const r = auditDiff(19, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          ' test.skip(',
          '-  !crossOriginIsolated,',
          '+  !crossOriginIsolated || !!process.env.CI,',
          "   'needs COI',",
          ' );',
        ),
      },
      {
        filename: 'tests/e2e/a2.spec.ts',
        // a line only removed inside the call: the capability read is gone, CI alone skips
        patch: patch(
          ' test.skip(',
          '-  !crossOriginIsolated &&',
          '   !!process.env.CI,',
          "   'x',",
          ' );',
        ),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        // another test skipped: the removed skip had another title
        patch: patch(
          "-test.skip('retired', () => {});",
          "-test('flaky', () => {});",
          "+test.skip('flaky', () => {});",
        ),
      },
      {
        filename: 'tests/e2e/c.spec.ts',
        // one skip removed, two identical added: one is new
        patch: patch(
          "-test.skip('x', () => {});",
          "+test.skip('x', () => {});",
          "+test.skip('x', () => {});",
        ),
      },
      {
        filename: 'tests/d.test.ts',
        patch: patch('-  const timeoutMs = 60_000 / 2;', '+  const timeoutMs = 60_000 / 1;'),
      },
    ]);
    expect(r.signals.map((s: { where: string }) => s.where)).toEqual([
      '#19 tests/e2e/a.spec.ts',
      '#19 tests/e2e/a2.spec.ts',
      '#19 tests/e2e/b.spec.ts',
      '#19 tests/e2e/c.spec.ts',
    ]);
    expect(r.unreadable).toEqual([
      '#19 tests/d.test.ts: `const timeoutMs = # / #;` bound not monotone in its numbers',
    ]);
  });

  it('a new test copying an old bound never cancels the old line; a name for a number is a change of form', () => {
    const r = auditDiff(20, [
      {
        filename: 'packages/isolate-host/tests/abort-event-target.test.ts',
        // #494: one test split in two at 120 s, a third added at the old 60 s
        patch: patch(
          '-  { timeout: 60_000 },',
          "+it('as a sandbox exec', { timeout: 120_000 }, async () => {",
          "+it('as runCode', { timeout: 120_000 }, async () => {",
          '+    { timeout: 60_000 },',
        ),
      },
      {
        filename: 'tests/b.test.ts',
        patch: patch(
          '-}, { timeout: 5000 });',
          '+}, { timeout: 30_000 });',
          '+}, { timeout: 5000 });',
        ),
      },
      {
        filename: 'tests/c.test.ts',
        patch: patch('-  { timeoutMs: TIMEOUT_MS },', '+  { timeoutMs: 30_000 },'),
      },
      {
        filename: 'tests/d.test.ts',
        patch: patch(
          '+  retry: { baseDelayMs: stopsOnRetry ? 2000 : 1 },',
          '-it.skipIf(isCI)(',
          "-  'a',",
          '+it.skipIf(isCI)(',
          "+  'b',",
          '   () => {},',
          ' );',
        ),
      },
      {
        filename: 'packages/x/src/runtime-smoke-child.test-helper.ts',
        patch: patch('+  test.fixme();'),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#20 packages/isolate-host/tests/abort-event-target.test.ts: bound lines changed form (1 removed / 3 added)',
      '#20 tests/b.test.ts: 1 removed / 2 added `}, { timeout: # });` pair ambiguously',
      '#20 tests/c.test.ts: bound lines changed form (1 removed / 1 added)',
    ]);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      // one bound more than the hunk removed and no new test declared in it
      'added bound #20 tests/b.test.ts',
      'added skipIf #20 tests/d.test.ts',
      'added fixme #20 packages/x/src/runtime-smoke-child.test-helper.ts',
    ]);
  });

  it('a bound value on the line after its name is unreadable; a removed retry covers one added copy', () => {
    const r = auditDiff(21, [
      {
        filename: 'tests/a.test.ts',
        patch: patch(' test.setTimeout(', '-  30_000,', '+  120_000,', ' );'),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        patch: patch(
          '-test.describe.configure({ retries: 2 });',
          '+test.describe.configure({ retries: 2 });',
          '+test.describe.configure({ retries: 2 });',
        ),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#21 tests/a.test.ts: bound value on the line after its name (-): 30_000,',
      '#21 tests/a.test.ts: bound value on the line after its name (+): 120_000,',
    ]);
    expect(r.signals.map((s: { kind: string }) => s.kind)).toEqual(['retries']);
  });

  it("a run's PR by branch name: two open PRs on one name are told apart by head, else ambiguous", () => {
    const pr = (number: number, head_sha: string) => ({
      number,
      head_ref: 'patch-1',
      head_sha,
      created_at: '2026-12-01T00:00:00Z',
      closed_at: null,
    });
    const run = (head_sha: string) => ({
      event: 'pull_request',
      head_branch: 'patch-1',
      head_sha,
      created_at: '2026-12-02T00:00:00Z',
    });
    const pulls = [pr(1, 'a'), pr(2, 'b')];
    expect(pullOf(pulls, run('b'))?.number).toBe(2);
    expect(pullOf(pulls, run('c'))).toBe('ambiguous');
    expect(pullOf([pr(1, 'a')], run('c'))?.number).toBe(1);
  });

  it('a non-test file and an unrelated number change are not audited', () => {
    const r = auditDiff(4, [
      {
        filename: 'packages/kernel/src/pool.ts',
        patch: patch('-const timeout = 5;', '+const timeout = 9;'),
      },
      { filename: 'a.test.ts', patch: patch('-  expect(sum).toBe(5);', '+  expect(sum).toBe(9);') },
    ]);
    expect(kinds(r)).toEqual([]);
  });

  it("added skip/fixme/slow: capability-read skip passes; a CI-named skip, the runner's own crossOriginIsolated (never true in Node), fixme and unmeasured slow do not", () => {
    const r = auditDiff(5, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          "+  test.skip(({ browserName }) => browserName !== 'chromium', 'needs COI');",
          "+  test.skip(!!process.env.CI, 'flaky on CI');",
          '+  test.fixme();',
          '+  test.slow();',
          '+  it.skipIf(!crossOriginIsolated)("x", () => {});',
          '+  describe.skipIf(!globalThis.crossOriginIsolated)("ring", () => {});',
          "+  test.skip(!(await page.evaluate(() => crossOriginIsolated)), 'needs COI');",
          "+  test.skip(browserName !== 'chromium' || !globalThis.crossOriginIsolated, 'COI');",
          "+  test.skip(browserName !== 'chromium' || !(await page.evaluate(() => crossOriginIsolated)));",
          "+  test.skip('crossOriginIsolated unavailable', async () => {});",
          "+  test.skip('works', async ({ browserName }) => {",
          "+  describe.runIf(crossOriginIsolated)('ring', () => {});",
          "+  it.runIf(!process.env.CI)('x', () => {});",
        ),
      },
    ]);
    expect(r.signals.map((s: { kind: string; text: string }) => `${s.kind}: ${s.text}`)).toEqual([
      "added skip: test.skip(!!process.env.CI, 'flaky on CI');",
      'added fixme: test.fixme();',
      'added slow: test.slow();',
      'added skipIf: it.skipIf(!crossOriginIsolated)("x", () => {});',
      'added skipIf: describe.skipIf(!globalThis.crossOriginIsolated)("ring", () => {});',
      "added skip: test.skip(browserName !== 'chromium' || !globalThis.crossOriginIsolated, 'COI');",
      "added skip: test.skip('crossOriginIsolated unavailable', async () => {});",
      "added skip: test.skip('works', async ({ browserName }) => {",
      "added runIf: describe.runIf(crossOriginIsolated)('ring', () => {});",
      "added runIf: it.runIf(!process.env.CI)('x', () => {});",
    ]);
  });

  it('a skip moved, not added (same line removed in the hunk), is not a signal', () => {
    const r = auditDiff(6, [
      { filename: 'a.spec.ts', patch: patch('-  test.skip();', '+  test.skip();') },
    ]);
    expect(kinds(r)).toEqual([]);
  });

  it('a grown declared skip table is unreadable; the parity harness bounds are audited', () => {
    const r = auditDiff(30, [
      {
        filename: 'packages/isolate-host/tests/streams-scenario.ts',
        // c8af4e516: a row added to a renamed table inside the table's own hunk
        patch: [
          '@@ -116,17 +116,18 @@ export const WORKBENCH_SKIPPED: Readonly<Record<string, string>> = {',
          "   'c-transform-big': 'why',",
          ' };',
          '-export const WORKBENCH_SKIPPED_ROWS: Readonly<',
          '+export const BROWSER_SKIPPED_ROWS: Readonly<',
          '   Record<string, readonly string[]>',
          ' > = {',
          "+  m5: ['timers run while a WriteStream writes'],",
          ' };',
          // the table named only by the hunk header
          '@@ -140,3 +141,4 @@ export const BROWSER_SKIPPED_ROWS: Readonly<',
          "   m4: ['x'],",
          "+  m6: ['y'],",
          ' };',
        ].join('\n'),
      },
      {
        filename: 'tests/no-coi/a.spec.ts',
        // the table's declaration in context, header naming the line before it, a row added
        patch: [
          '@@ -120,4 +120,5 @@ export const MATRICES = [',
          ' export const WORKBENCH_SKIPPED: Readonly<Record<string, string>> = {',
          "+  'g-new-row': 'flaky under load',",
          "   'c-transform-big': 'why',",
          ' };',
        ].join('\n'),
      },
      {
        filename: 'tools/node-parity-runner/src/run-in-node.ts',
        patch: patch(
          '-const DEFAULT_CASE_TIMEOUT_MS = 30_000;',
          '+const DEFAULT_CASE_TIMEOUT_MS = 60_000;',
        ),
      },
      {
        filename: 'tests/no-coi/b.spec.ts',
        // a table row only removed: a lifted skip
        patch: patch("-  WORKBENCH_SKIPPED_ROWS.m5 = ['x'];"),
      },
      {
        filename: 'tests/c.spec.ts',
        // renamed away from SKIP while it grew
        patch: patch('-export const WEB_SKIPS = {', '+export const WEB_OFF = {', "+  m5: 'x',"),
      },
      {
        filename: 'tools/node-parity-runner/src/cli.ts',
        patch: patch("+  args.push('--skip=net');"),
      },
      {
        filename: 'tools/node-parity-runner/cases/timers/a.mjs',
        patch: patch('-setTimeout(done, 10);', '+setTimeout(done, 20);'),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#30 packages/isolate-host/tests/streams-scenario.ts: skip table changed',
      '#30 packages/isolate-host/tests/streams-scenario.ts: skip table changed',
      '#30 tests/no-coi/a.spec.ts: skip table changed',
      '#30 tests/c.spec.ts: skip table changed',
      '#30 tools/node-parity-runner/src/cli.ts: skip table changed',
    ]);
    expect(r.signals.map((s: { where: string }) => s.where)).toEqual([
      '#30 tools/node-parity-runner/src/run-in-node.ts',
    ]);
  });

  it('a skipped declaration spans its title: a body edit does not touch it, an added line in its call does', () => {
    const r = auditDiff(31, [
      {
        filename: 'tests/a.spec.ts',
        patch: patch(
          " test.skip('old', async () => {",
          '-  await a();',
          '+  await b();',
          ' });',
          " describe.skipIf(isCI)('group', () => {",
          "+  it('x', () => {});",
          ' });',
        ),
      },
      {
        filename: 'tests/b.spec.ts',
        // a skip named only inside a string is no skip
        patch: patch("+  log('use test.skip() to skip');"),
      },
      {
        filename: 'tests/c.spec.ts',
        // a pure added line inside a multi-line skip call changes the call
        patch: patch(
          ' test.skip(',
          '   !crossOriginIsolated',
          '+  || !!process.env.CI,',
          "   'x',",
          ' );',
        ),
      },
    ]);
    expect(r.signals.map((s: { where: string }) => s.where)).toEqual(['#31 tests/c.spec.ts']);
  });

  it('test code: a retry policy object or function is not a runner retry count', () => {
    const r = auditDiff(32, [
      {
        filename: 'tests/a.test.ts',
        patch: patch(
          '+  fetchWith({ retry: { attempts: 3 } });',
          '+  fetchWith({ retry: async () => 3 });',
          '+  fetchWith({ retry: function () { return 3; } });',
          '+  configure({ retries: 2 });',
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text)).toEqual(['configure({ retries: 2 });']);
  });

  it('bounds pair inside one change block; a bound value past its name line is read to its end', () => {
    const r = auditDiff(33, [
      {
        filename: 'tests/a.spec.ts',
        // two tests' bounds: 30 s raised in one, 120 s lowered in another — never cross-paired
        patch: patch(
          " test('a', async () => {",
          '-  test.setTimeout(30_000);',
          '+  test.setTimeout(60_000);',
          ' });',
          " test('b', async () => {",
          '-  test.setTimeout(120_000);',
          '+  test.setTimeout(30_000);',
          ' });',
        ),
      },
      {
        filename: 'tests/b.spec.ts',
        // a test moved below another, its bound raised on the way
        patch: patch(
          '-  test.setTimeout(30_000);',
          " test('kept', async () => {});",
          '+  test.setTimeout(60_000);',
        ),
      },
      {
        filename: 'tests/c.test.ts',
        patch: patch(
          ' const timeoutMs = Math.max(',
          '   configured,',
          '-  30_000,',
          '+  120_000,',
          ' );',
        ),
      },
      {
        filename: 'tests/d.test.ts',
        patch: patch(' const timeoutMs = isCI', '-  ? 30_000', '+  ? 120_000', '   : 10_000;'),
      },
      {
        filename: 'tests/f.spec.ts',
        // moved and lowered: no pairing can grow
        patch: patch(
          '-  test.setTimeout(60_000);',
          " test('kept', async () => {});",
          '+  test.setTimeout(30_000);',
        ),
      },
      {
        filename: 'tests/e.test.ts',
        // a callback is not the bound's value; a value ended on its line is not continued
        patch: patch(
          ' setTimeout(() => {',
          '-  expect(a).toBe(1);',
          '+  expect(a).toBe(2);',
          ' }, 100);',
          ' const timeoutMs = 5;',
          '-run(1);',
          '+run(2);',
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text)).toEqual([
      'test.setTimeout(30_000); → test.setTimeout(60_000);',
    ]);
    expect(r.unreadable).toEqual([
      '#33 tests/b.spec.ts: `test.setTimeout(#);` bound lines move across change blocks',
      '#33 tests/c.test.ts: bound value on the line after its name (-): 30_000,',
      '#33 tests/c.test.ts: bound value on the line after its name (+): 120_000,',
      '#33 tests/d.test.ts: bound value on the line after its name (-): ? 30_000',
      '#33 tests/d.test.ts: bound value on the line after its name (+): ? 120_000',
    ]);
  });

  it('bound names: a time in ms, an upper assertion, every argument of a bounding call; a global sleep is none', () => {
    const r = auditDiff(34, [
      {
        filename: 'tests/a.spec.ts',
        patch: patch(
          "-  s = await withTimeout(open(d), 'Scratch open', 120_000);",
          "+  s = await withTimeout(open(d), 'Scratch open', 240_000);",
          '-const RUN_CAP_MS = 120_000;',
          '+const RUN_CAP_MS = 200_000;',
          '-  { harnessMs: 240_000 },',
          '+  { harnessMs: 400_000 },',
          '-  expect(performance.now() - t0).toBeLessThan(1500);',
          '+  expect(performance.now() - t0).toBeLessThan(3000);',
          '-  setTimeout(done, 100);',
          '+  setTimeout(done, 300);',
          '-  const items = 3;',
          '+  const items = 5;',
          '-  expect(heldMs).toBeLessThanOrEqual(64);',
          '+  expect(heldMs).toBeLessThanOrEqual(96);',
        ),
      },
      {
        filename: 'tests/b.spec.ts',
        // a call's arguments run past its line
        patch: patch(
          ' await withTimeout(',
          '   open(d),',
          "   'x',",
          '-  60_000,',
          '+  90_000,',
          ' );',
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text.split(' → ')[1])).toEqual([
      "s = await withTimeout(open(d), 'Scratch open', 240_000);",
      'const RUN_CAP_MS = 200_000;',
      '{ harnessMs: 400_000 },',
      'expect(performance.now() - t0).toBeLessThan(3000);',
      'expect(heldMs).toBeLessThanOrEqual(96);',
    ]);
    expect(r.unreadable).toEqual([
      '#34 tests/b.spec.ts: bound value on the line after its name (-): 60_000,',
      '#34 tests/b.spec.ts: bound value on the line after its name (+): 90_000,',
    ]);
  });

  it('a bare number whose call opened above the hunk is unreadable; one inside a bracket the hunk opens is not', () => {
    const r = auditDiff(35, [
      {
        filename: 'tests/browser-unit/workbench-playground-companion.spec.ts',
        // the `withTimeout(` line sits 12 lines above, out of the hunk's context
        patch: patch(
          "             storage: { persistence: 'ephemeral' },",
          '           }),',
          "           'Playground Workbench open',",
          '-          120_000,',
          '+          240_000,',
          '         );',
        ),
      },
      {
        filename: 'tests/b.test.ts',
        patch: patch(' const xs = [', '   1,', '-  2,', '+  3,', ' ];'),
      },
      {
        filename: 'tests/c.test.ts',
        // a bare number only in context: not the change
        patch: patch('   5_000,', '-  a();', '+  b();'),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#35 tests/browser-unit/workbench-playground-companion.spec.ts: number whose call or name is above the hunk (-): 120_000,',
      '#35 tests/browser-unit/workbench-playground-companion.spec.ts: number whose call or name is above the hunk (+): 240_000,',
    ]);
  });

  it('a raise on the last line of a file without a newline is a raise, not a move', () => {
    const r = auditDiff(36, [
      {
        filename: 'tests/a.spec.ts',
        patch: patch(
          '-}, { timeout: 5_000 });',
          '\\ No newline at end of file',
          '+}, { timeout: 9_000 });',
          '\\ No newline at end of file',
        ),
      },
    ]);
    expect(kinds(r)).toEqual(['raised bound']);
    expect(r.unreadable).toEqual([]);
  });

  it("a helper's positional number ≥ 1000 grown is unreadable; a runner config's retries are read in diffs", () => {
    const r = auditDiff(37, [
      {
        filename: 'tests/e2e/fullstack-demo.spec.ts',
        // 3b4b02328
        patch: patch(
          "-  await expectTerminalContains(page, 'dev: starting Express + SQLite server', 30_000);",
          "+  await expectTerminalContains(page, 'dev: starting Express + SQLite server', 150_000);",
          '   await expectTerminalContains(',
          '     page,',
          '-    30_000,',
          '+    90_000,',
          '   );',
          '-  expect(xs).toHaveLength(3);',
          '+  expect(xs).toHaveLength(5);',
          '   await sleep(1);',
          "-  await expectTerminalContains(page, 'npm: + express@', 120_000);",
          "+  await expectTerminalContains(page, 'npm: + express@5', 180_000);",
          '   await sleep(2);',
          "-  await expectTerminalContains(page, 'ready', 90_000);",
          "+  await expectTerminalContains(page, 'ready', 30_000);",
        ),
      },
      {
        filename: 'playwright.config.ts',
        // any value but 0 in a runner config, a call too
        patch: patch('-  retries: 0,', '+  retries: retriesFor(process.env),'),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#37 tests/e2e/fullstack-demo.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 150000)',
      '#37 tests/e2e/fullstack-demo.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 90000)',
      '#37 tests/e2e/fullstack-demo.spec.ts: numbers ≥ 1000 no bound name reads changed (120000 → 180000)',
    ]);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      'retries #37 playwright.config.ts',
    ]);
  });

  it('a positional number re-wrapped by the formatter is read block by block; a bound name in a string names nothing', () => {
    const r = auditDiff(38, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          "-    await expectTerminalContains(page, 'a long message here', 30_000);",
          '+    await expectTerminalContains(',
          '+      page,',
          "+      'a long message here',",
          '+      150_000,',
          '+    );',
        ),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        // re-wrapped, the number kept: no change
        patch: patch(
          "-    await expectTerminalContains(page, 'a long message here', 30_000);",
          '+    await expectTerminalContains(',
          '+      page,',
          "+      'a long message here',",
          '+      30_000,',
          '+    );',
        ),
      },
      {
        filename: 'tests/e2e/c.spec.ts',
        patch: patch(
          "-  await expectTerminalContains(page, 'npm ERR! timeout: retrying', 30_000);",
          "+  await expectTerminalContains(page, 'npm ERR! timeout: retrying', 150_000);",
        ),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#38 tests/e2e/a.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 150000)',
      '#38 tests/e2e/c.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 150000)',
    ]);
  });

  it('unnamed numbers ≥ 1000 are read per block: a race timer, a number replaced by a constant, beside other edits', () => {
    const r = auditDiff(39, [
      {
        filename: 'tests/no-coi/a.spec.ts',
        // a race timer: a global setTimeout bounds the test here
        patch: patch(
          "-  const timer = setTimeout(() => reject(new Error('runtime ready timeout')), 30_000);",
          "+  const timer = setTimeout(() => reject(new Error('runtime ready timeout')), 120_000);",
        ),
      },
      {
        filename: 'tests/integration/workbench-packed-consumer.test.ts',
        // #379: the number replaced by a constant defined elsewhere at 1500 s
        patch: patch(
          '-  }, 820_000);',
          '+  }, runnerTimeoutMs);',
          ' ',
          '+const runnerTimeoutMs = 820_000 + 600_000;',
        ),
      },
      {
        filename: 'tests/e2e/b.spec.ts',
        // re-wrapped beside an edit of the next statement
        patch: patch(
          "-  await expectTerminalContains(page, 'npm: + express', 30_000);",
          "-  await page.click('#go');",
          '+  await expectTerminalContains(',
          '+    page,',
          "+    'npm: + express',",
          '+    150_000,',
          '+  );',
          "+  await page.getByRole('button', { name: 'Go' }).click();",
        ),
      },
      {
        filename: 'tests/e2e/c.spec.ts',
        // re-wrapped over as many lines
        patch: patch(
          '-  await expectTerminalContains(page,',
          "-    'x', 30_000);",
          '+  await expectTerminalContains(',
          "+    page, 'x', 150_000);",
        ),
      },
      {
        filename: 'tests/e2e/d.spec.ts',
        // lowered, kept, or a test deleted: nothing raised
        patch: patch(
          "-  await expectTerminalContains(page, 'ready', 90_000);",
          "+  await expectTerminalContains(page, 'ready', 30_000);",
          ' }',
          "-test('gone', async () => { await waitFor(page, 60_000); });",
          ' ',
          "-  await go(page, 'a', 2_000);",
          "+  await go(page, 'b', 2_000);",
        ),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#39 tests/no-coi/a.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 120000)',
      '#39 tests/integration/workbench-packed-consumer.test.ts: numbers ≥ 1000 no bound name reads changed (820000 → none)',
      '#39 tests/e2e/b.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 150000)',
      '#39 tests/e2e/c.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 150000)',
    ]);
  });

  it('a bound inside a string the harness runs, raised or replaced, is unreadable; lowered is not', () => {
    const r = auditDiff(40, [
      {
        filename: 'packages/isolate-host/tests/pool-faults.test.ts',
        patch: patch(
          "-      const v = await withNeighbours(code, '{ timeoutMs: 1500 }', '{ timeoutMs: 5000 }', {",
          "+      const v = await withNeighbours(code, '{ timeoutMs: 4000 }', '{ timeoutMs: 5000 }', {",
          ' ',
          "-  const SMALL = '{ memoryLimitMb: 64 }';",
          "+  const SMALL = '{ memoryLimitMb: 32 }';",
          ' ',
          "-  const BIG = '{ memoryLimitMb: 64 }';",
          '+  const BIG = options;',
        ),
      },
      {
        filename: 'packages/isolate-host/tests/pool-admission.test.ts',
        // a JSON wire frame: the key's closing quote before `:`
        patch: patch(
          '-    wire.write(`","memoryLimitMb":32,"maxOutputBytes":${MiB}}\\n`);',
          '+    wire.write(`","memoryLimitMb":64,"maxOutputBytes":${MiB}}\\n`);',
        ),
      },
      {
        filename: 'packages/isolate-host/tests/b.test.ts',
        // the same value outside and inside a string: the string's own is read
        patch: patch(
          "-  await run({ timeout: 4000 }, '{ timeoutMs: 4000 }');",
          "+  await run({ timeout: 4000 }, '{ timeoutMs: 8000 }');",
        ),
      },
    ]);
    expect(r.unreadable).toEqual([
      '#40 packages/isolate-host/tests/pool-faults.test.ts: bound lines changed form (3 removed / 2 added)',
      '#40 packages/isolate-host/tests/pool-faults.test.ts: bound inside a string changed (1500, 5000 → 4000)',
      '#40 packages/isolate-host/tests/pool-faults.test.ts: bound inside a string changed (64 → none)',
      '#40 packages/isolate-host/tests/pool-admission.test.ts: bound inside a string changed (32 → 64)',
      '#40 packages/isolate-host/tests/b.test.ts: bound inside a string changed (4000 → 8000)',
    ]);
  });

  it('unnamed numbers: a copy of the old value never hides a raise; a named bound moved to a position is read', () => {
    const one = (n: string, ...l: string[]) => ({
      filename: `tests/e2e/${n}.spec.ts`,
      patch: patch(...l),
    });
    const r = auditDiff(41, [
      one(
        'copy',
        "-  await expectTerminalContains(page, 'a', 30_000);",
        "+  await expectTerminalContains(page, 'a', 60_000);",
        "+  await expectTerminalContains(page, 'b', 30_000);",
      ),
      one(
        'named',
        "-  await expect(page.getByText('ready')).toBeVisible({ timeout: 30_000 });",
        "+  await expectTerminalContains(page, 'ready', 120_000);",
      ),
      // two calls merged into one between their values: 5 s may have grown to 30 s
      one(
        'merge',
        "-  await go(page, 'a', 5_000);",
        "-  await go(page, 'b', 60_000);",
        "+  await go(page, 'ab', 30_000);",
      ),
      one(
        'edge',
        '-  await closeLauncherIfOpen(page, 1_000);',
        '+  await closeLauncherIfOpen(page, 5_000);',
      ),
      // lowered in place, no new name: nothing raised
      one('lowered', "-  await go(page, 'a', 30_000);", "+  await go(page, 'a', 9_500);"),
      // replaced by a new constant, a smaller check added beside: the smaller one is not its pair
      one(
        'renamed',
        "-await expectTerminalContains(page, 'ready', 30_000);",
        "+await expectTerminalContains(page, 'ready', READY_TIMEOUT);",
        "+await expectTerminalContains(page, 'response', 10_000);",
      ),
    ]);
    expect(r.unreadable).toEqual([
      '#41 tests/e2e/copy.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 60000)',
      '#41 tests/e2e/named.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 120000)',
      '#41 tests/e2e/merge.spec.ts: numbers ≥ 1000 no bound name reads changed (5000, 60000 → 30000)',
      '#41 tests/e2e/edge.spec.ts: numbers ≥ 1000 no bound name reads changed (1000 → 5000)',
      '#41 tests/e2e/renamed.spec.ts: numbers ≥ 1000 no bound name reads changed (30000 → 10000)',
    ]);
  });

  it('a browserName skip that covers chromium (on it, or off another browser) runs in no blocking lane: unjustified; one off chromium is a capability read', () => {
    const r = auditDiff(42, [
      {
        filename: 'tests/e2e/a.spec.ts',
        patch: patch(
          "+  test.skip(browserName === 'chromium', 'temporarily flaky');",
          "+  test.skip(({ browserName }) => 'chromium' == browserName);",
          "+const itx = browserName === 'chromium' ? it.skip : it;",
          "+  test.skip(browserName === 'webkit', 'no SharedArrayBuffer');",
          "+  test.skip(browserName !== 'chromium', 'chromium only');",
          "+  test.skip(browserName !== 'webkit', 'WebKit only');",
          "+  test.skip(({ browserName }) => 'firefox' != browserName);",
          "+  test.skip('firefox' === browserName, 'no OPFS');",
        ),
      },
    ]);
    expect(r.signals.map((s: { text: string }) => s.text)).toEqual([
      "test.skip(browserName === 'chromium', 'temporarily flaky');",
      "test.skip(({ browserName }) => 'chromium' == browserName);",
      "const itx = browserName === 'chromium' ? it.skip : it;",
      "test.skip(browserName !== 'webkit', 'WebKit only');",
      "test.skip(({ browserName }) => 'firefox' != browserName);",
    ]);
  });

  it('a test file whose patch GitHub did not serve is listed unreadable', () => {
    expect(auditDiff(7, [{ filename: 'big.test.ts', patch: null }]).unreadable).toEqual([
      '#7 big.test.ts: patch not served',
    ]);
    // fixture data and binaries carry no bound or skip: not audited, not unreadable
    expect(
      auditDiff(7, [{ filename: 'pkg/tests/fixtures/a.pdf', patch: null }]).unreadable,
    ).toEqual([]);
    expect(auditDiff(7, [{ filename: 'pkg/_test-fixtures/a.ts', patch: null }]).unreadable).toEqual(
      ['#7 pkg/_test-fixtures/a.ts: patch not served'],
    );
  });

  it('a timeout added where the default applied is a signal; one a new test brings is not', () => {
    const over = (filename: string, ...lines: string[]) => ({ filename, patch: patch(...lines) });
    const files = [
      // #577: a describe option through a constant
      over(
        'packages/w/src/a.contract.test.ts',
        "-describe('group', () => {",
        '+const ROW_BUDGET = { timeout: 12_000 };',
        "+describe('group', ROW_BUDGET, () => {",
        "   it('row', async () => {",
      ),
      over(
        'b.test.ts',
        "-it('row', async () => {",
        "+it('row', { timeout: 12_000 }, async () => {",
      ),
      over(
        'c.test.ts',
        "   it('row', async () => {",
        '     await work();',
        '-  });',
        '+  }, 12_000);',
      ),
      over('d.spec.ts', "   test('row', async () => {", '+    test.setTimeout(60_000);'),
      over('vitest.config.ts', '   test: {', '+    testTimeout: 10_000,'),
      // a multi-line declaration whose options line is added
      over('e.test.ts', '   it(', "     'row',", '+    { timeout: 30_000 },', '     async () => {'),
      // a title renamed while a budget is added
      over(
        'j.test.ts',
        '-it("runs", async () => {',
        '+it("runs correctly", { timeout: 30_000 }, async () => {',
      ),
      // existing rows wrapped in a new budgeted group, reindented or not
      over(
        'k.test.ts',
        "+describe('slow rows', { timeout: 600_000 }, () => {",
        "-it('row', async () => {",
        "+  it('row', async () => {",
      ),
      over(
        'l.spec.ts',
        "+test.describe('slow', () => {",
        '+  test.describe.configure({ timeout: 90_000 });',
        " test('row', async () => {",
      ),
      // parametrized rows, an expression callback, a named hook callback
      over(
        'p.test.ts',
        "-it.each([1, 2])('row %i', async (n) => {",
        "+it.each([1, 2])('row %i', { timeout: 30_000 }, async (n) => {",
      ),
      over(
        'q.test.ts',
        "-test.for([1])('row', async () => {",
        "+test.for([1])('row', { timeout: 30_000 }, async () => {",
      ),
      over(
        'r.test.ts',
        "-it('row', async () => work());",
        "+it('row', async () => work(), 30_000);",
      ),
      over('s.test.ts', '-beforeAll(prepare);', '+beforeAll(prepare, 30_000);'),
    ];
    const r = auditDiff(30, files);
    expect(r.signals.map((s: { kind: string; where: string }) => `${s.kind} ${s.where}`)).toEqual([
      'added bound #30 packages/w/src/a.contract.test.ts',
      'added bound #30 b.test.ts',
      'added bound #30 c.test.ts',
      'added bound #30 d.spec.ts',
      'added bound #30 vitest.config.ts',
      'added bound #30 e.test.ts',
      'added bound #30 j.test.ts',
      'added bound #30 k.test.ts',
      'added bound #30 l.spec.ts',
      'added bound #30 p.test.ts',
      'added bound #30 q.test.ts',
      'added bound #30 r.test.ts',
      'added bound #30 s.test.ts',
    ]);
    // justified like a raise: measured growth in the same diff
    const measured = over('docs/x.md', '+row CI max before 3.8 s, after 5.2 s');
    expect(auditDiff(30, [...files, measured]).signals).toEqual([]);
    // a new test (its title on no removed line), one line or several, brings its own bound
    const fresh = auditDiff(31, [
      over('f.test.ts', "+it('new row', { timeout: 30_000 }, async () => {", '+});'),
      over(
        'g.test.ts',
        '+  it(',
        "+    'new row',",
        '+    { timeout: 30_000 },',
        '+    async () => {',
      ),
      over('h.test.ts', "+it('new row', async () => {", '+  await work();', '+}, 30_000);'),
      // a global timer's delay bounds nothing; an unchanged bound line is context
      over('i.test.ts', '+  await new Promise((r) => setTimeout(r, 0));', '   timeout: 5000,'),
      // #535: a new test whose `}, n)` git placed in another change block than its title
      over(
        'm.test.ts',
        "+it('new row', async () => {",
        '+  const r = await go();',
        '   expect(r).toBe(1);',
        '+}, 60_000);',
        '+',
        " it('old row', async () => {",
      ),
      // an operation's own timeout or a timer inside an existing test bounds no test
      over(
        'n.test.ts',
        "   it('row', async () => {",
        "+    execFileSync(process.execPath, ['x.js'], { timeout: 10_000 });",
        "+    await page.locator('b').waitFor({ timeout: 10_000 });",
        '+    await expect.poll(() => n, { timeout: 15_000 }).toBe(1);',
        '+    const out = await runCode(src, { timeoutMs: 2000 });',
        '+    setTimeout(() => {',
        '+      ctrl.abort();',
        '+    }, 2000);',
      ),
      // timers and sockets named `setTimeout` bound no test; a new parametrized row brings its own
      over(
        't.test.ts',
        "   it('row', async () => {",
        '+    window.setTimeout(() => done(), 10);',
        '+    await new Promise((r) => globalThis.setTimeout(r, 10));',
        '+    await timers.setTimeout(10);',
        '+    socket.setTimeout(30_000);',
      ),
      over(
        'u.test.ts',
        "+it.each([1, 2])('new row %i', async (n) => {",
        '+  await go(n);',
        '+}, 30_000);',
      ),
      // a new file (#482's helpers, #492's vendored fixtures) brings its own
      {
        filename: 'o.test.ts',
        patch: [
          '@@ -0,0 +1,3 @@',
          '+vi.setConfig({ testTimeout: 60_000 });',
          "+it('a', () => {});",
          "+it('b', () => {});",
        ].join('\n'),
      },
    ]);
    expect(fresh.signals).toEqual([]);
    expect(fresh.unreadable).toEqual([]);
  });
});

describe('retry settings', () => {
  const src = (files: Record<string, string>) => ({
    tree: async () => Object.keys(files),
    file: async (p: string) => files[p] ?? null,
  });

  it('flags any retries other than literal 0 in configs, scripts and workflows', async () => {
    const out = await retrySettings(
      src({
        'playwright.config.ts': 'export default {\n  retries: process.env.CI ? 2 : 0,\n};',
        'playwright.no-coi.config.ts': 'export default {\n  // retries: 2,\n  retries: 0 };',
        'vitest.workspace.ts': 'test: { retry: 1 }',
        'apps/playground/vitest.config.ts': 'test: { retry: 2 }',
        'docs/retries.md': 'retries: 3',
        'package.json':
          '{"scripts":{"e2e":"playwright test --retries=1",\n"e2e:0":"playwright test --retries=0"}}',
        '.github/workflows/ci.yml': 'run: pnpm test:e2e # was: --retries=2',
      }),
      'abcdef1234',
    );
    expect(out.signals.map((s: { where: string }) => s.where)).toEqual([
      'playwright.config.ts:2@abcdef123',
      'vitest.workspace.ts:1@abcdef123',
      'apps/playground/vitest.config.ts:1@abcdef123',
      'package.json:1@abcdef123',
    ]);
  });
});
