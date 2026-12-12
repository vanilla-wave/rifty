import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { gatingLane, reportLane } from './lanes.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { LINE_MAX, linesOf, readLog } from './log-reader.mjs';

const parseTestLog = (text: string) => {
  const { failed, flaky } = readLog(text);
  return { failed, flaky };
};
const assertionLines = (text: string) => new Map(Object.entries(readLog(text).assertions));

// Excerpts of real CI job logs (runner timestamps and ANSI kept as GitHub serves them).
const VITEST = [
  '2026-12-01T20:30:01.0000000Z \x1b[31m⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\x1b[39m',
  '2026-12-01T20:30:01.0000001Z  \x1b[41mFAIL\x1b[49m \x1b[30m|isolate-host|\x1b[39m  packages/isolate-host/tests/sandbox-template-layer.test.ts > the template layer on the wire (ADR-0572 §1, §5) > a worker that ran over a template is not retired for holding it',
  '2026-12-01T20:30:01.0000002Z  FAIL |unit| tools/agent-bench/src/lifecycle.fault.test.ts [ tools/agent-bench/src/lifecycle.fault.test.ts ]',
  '2026-12-01T20:30:02.0000000Z  Test Files  2 failed | 979 passed | 8 skipped (988)',
].join('\n');

const PLAYWRIGHT = [
  '2026-11-16T23:53:18.5677341Z   1) tests/browser-unit/vite-at-root.spec.ts:192:3 › watched dev server at root / matches real Node + Vite 7.3.6 ',
  '2026-11-16T23:53:18.5703804Z   2 failed',
  '2026-11-16T23:53:18.5704563Z     tests/browser-unit/vite-at-root.spec.ts:192:3 › watched dev server at root / matches real Node + Vite 7.3.6 ',
  '2026-11-16T23:53:18.5705650Z     [chromium] › tests/e2e/m0-boot.spec.ts:40:5 › M0 — Foundation › boots ',
  '2026-11-16T23:53:18.5705700Z   1 flaky',
  '2026-11-16T23:53:18.5705800Z     [chromium] › tests/e2e/ai-mode.spec.ts:12:3 › compaction marker survives ',
  '2026-11-16T23:53:18.5706233Z   1 skipped',
  '2026-11-16T23:53:18.5706625Z   387 passed (49.9m)',
].join('\n');

const PARITY = [
  '2026-11-29T21:52:12.8376947Z   ✓ worker_threads/worker-port-held.case.ts',
  '2026-11-29T21:52:13.0000000Z   ✗ events/poison-all.case.ts',
  '2026-11-29T21:52:15.3308905Z 1 case(s) failed',
].join('\n');

describe('parseTestLog', () => {
  it('reads vitest FAIL lines, test- and file-level, without project or ANSI', () => {
    expect(parseTestLog(VITEST)).toEqual({
      failed: [
        'packages/isolate-host/tests/sandbox-template-layer.test.ts > the template layer on the wire (ADR-0572 §1, §5) > a worker that ran over a template is not retired for holding it',
        'tools/agent-bench/src/lifecycle.fault.test.ts',
      ],
      flaky: [],
    });
  });

  // vitest 3.2.7 (main since #647) prints the project as a colour badge, no `|…|`: jobs
  // 146778742800 and 146842479614 (run 47861314856 / 47879318661), kept as served
  it('reads vitest 3 FAIL lines whose project is a badge, and the assertion under each', () => {
    const log = [
      '2026-12-07T16:13:07.6245046Z \x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m \x1b[30m\x1b[42m conformance \x1b[49m\x1b[39m tests/conformance/builtins/event-loop.test.ts\x1b[2m > \x1b[22mevent loop\x1b[2m > \x1b[22mthen-wrapper drains every pending nextTick before its callback (gate preserved)',
      "2026-12-07T16:13:07.6261224Z \x1b[31m\x1b[1mAssertionError\x1b[22m: expected [ 'promise' ] to deeply equal [ 'tickA', 'tickB', 'promise' ]\x1b[39m",
      '2026-12-07T17:41:23.4098646Z \x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m \x1b[30m\x1b[42m unit \x1b[49m\x1b[39m packages/workbench/src/workers/workbench-snapshot-apply-validation.contract.test.ts\x1b[2m [ packages/workbench/src/workers/workbench-snapshot-apply-validation.contract.test.ts ]\x1b[22m',
      '2026-12-07T17:41:23.4118676Z \x1b[31m\x1b[1mError\x1b[22m: Hook timed out in 30000ms.',
    ].join('\n');
    const conformance =
      'tests/conformance/builtins/event-loop.test.ts > event loop > then-wrapper drains every pending nextTick before its callback (gate preserved)';
    const file =
      'packages/workbench/src/workers/workbench-snapshot-apply-validation.contract.test.ts';
    expect(parseTestLog(log).failed).toEqual([file, conformance]);
    expect(assertionLines(log)).toEqual(
      new Map([
        [
          conformance,
          "AssertionError: expected [ 'promise' ] to deeply equal [ 'tickA', 'tickB', 'promise' ]",
        ],
        [file, 'Error: Hook timed out in 30000ms.'],
      ]),
    );
  });

  it('reads a badge whatever the project name: spaces, scope, colon', () => {
    const log = [
      ' FAIL   browser (chromium)  a.test.ts > t',
      ' FAIL   @rifty/vfs  b.test.ts > t',
      ' FAIL   node:unit  c.test.ts [ c.test.ts ]',
      ' FAIL  d.test.ts > mentions e.test.ts',
    ].join('\n');
    expect(parseTestLog(log).failed).toEqual([
      'a.test.ts > t',
      'b.test.ts > t',
      'c.test.ts',
      'd.test.ts > mentions e.test.ts',
    ]);
  });

  it('keeps a test title ending in brackets: `[e]` and `[file]` stay two ids (exit-differential lanes)', () => {
    const log = [
      ' FAIL |isolate-host| packages/isolate-host/tests/exit-differential.test.ts > exit > exit/throw [e]',
      ' FAIL |isolate-host| packages/isolate-host/tests/exit-differential.test.ts > exit > exit/throw [file]',
    ].join('\n');
    expect(parseTestLog(log).failed).toEqual([
      'packages/isolate-host/tests/exit-differential.test.ts > exit > exit/throw [e]',
      'packages/isolate-host/tests/exit-differential.test.ts > exit > exit/throw [file]',
    ]);
  });

  it("reads Playwright's end summary: failed and flaky blocks, ids without line/column or project", () => {
    expect(parseTestLog(PLAYWRIGHT)).toEqual({
      failed: [
        'tests/browser-unit/vite-at-root.spec.ts > watched dev server at root / matches real Node + Vite 7.3.6',
        'tests/e2e/m0-boot.spec.ts > M0 — Foundation > boots',
      ],
      flaky: ['tests/e2e/ai-mode.spec.ts > compaction marker survives'],
    });
  });

  it('drops the `─` padding Playwright fills its summary line with (real log, job 141408343995)', () => {
    const log = [
      '2026-11-29T16:51:22.7445901Z   1 failed',
      '2026-11-29T16:51:22.7446436Z     tests/browser-unit/node-file-parity.spec.ts:45:1 › node <file> matches Node (COI Workbench) ────',
      '2026-11-29T16:51:22.7446971Z   1 skipped',
    ].join('\n');
    expect(parseTestLog(log).failed).toEqual([
      'tests/browser-unit/node-file-parity.spec.ts > node <file> matches Node (COI Workbench)',
    ]);
  });

  it('reads parity ✗ rows', () => {
    expect(parseTestLog(PARITY).failed).toEqual(['parity:events/poison-all.case.ts']);
  });

  it('finds no id in a red log that names no failing test (fail-closed is the caller’s)', () => {
    const log =
      '2026-12-01T00:00:00Z  Test Files  930 passed (938)\n2026-12-01T00:00:01Z ##[error]Process completed with exit code 1.';
    expect(parseTestLog(log)).toEqual({ failed: [], flaky: [] });
  });

  it('an id survives a moved line: same test, other line/column', () => {
    const a = parseTestLog('  1 failed\n    tests/x.spec.ts:10:3 › t ');
    const b = parseTestLog('  1 failed\n    tests/x.spec.ts:99:7 › t ');
    expect(a.failed).toEqual(b.failed);
  });
});

describe('lanes', () => {
  it('maps the gating workflow jobs; an unknown name has no lane', () => {
    expect(gatingLane('unit-and-conformance (run)')).toBe('node');
    expect(gatingLane('e2e-chromium (light, 3, 8)')).toBe('browser');
    expect(gatingLane('browser-unit-chromium (suite)')).toBe('browser');
    expect(gatingLane('no-coi-chromium (streams)')).toBe('browser');
    expect(gatingLane('browser-floor-chromium')).toBe('browser');
    expect(gatingLane('lint-and-typecheck')).toBe('static');
    expect(gatingLane('CI gate')).toBe('gate');
    expect(gatingLane('Change scope')).toBe('change-scope');
    expect(gatingLane('unit-and-conformance (run, 2, 2)')).toBe('node');
    expect(reportLane('CI', 'unit-and-conformance (run, 2, 2)', true)).toBe('node:run');
    expect(gatingLane('e2e-deploy')).toBe('browser');
    expect(reportLane('CI', 'e2e-deploy', true)).toBe('e2e-deploy');
    expect(gatingLane('build')).toBe('build');
    expect(gatingLane('node-isolate')).toBeNull();
  });

  it('report lanes: browser by suite, node by matrix value, other workflows by name', () => {
    expect(reportLane('CI', 'e2e-chromium (light, 3, 8)', true)).toBe('e2e-chromium');
    expect(reportLane('CI', 'unit-and-conformance (parity)', true)).toBe('node:parity');
    expect(reportLane('Netlify', 'deploy', false)).toBe('workflow:Netlify');
  });
});

describe('assertionLines: the one log line a public record of a red carries', () => {
  it('takes the first non-empty line after each format’s failure header, the end summary winning', () => {
    const log = [
      '2026-12-01T19:51:44.0Z  FAIL |isolate-host|  packages/a/tests/x.test.ts > s > t',
      '2026-12-01T19:51:44.1Z \x1b[31mAssertionError: expected 2 to be less than or equal to 1\x1b[39m',
      ' ❯ packages/a/tests/x.test.ts:140:36',
      '  1) [chromium] › tests/browser-unit/y.spec.ts:56:3 › boots ───',
      '',
      '    Retry #1 ───',
      '    Error: COI module-not-found-package vs its pin',
      '  ✗ process/exit-lifecycle-child.case.ts',
      '    error: Error: child realm exceeded keepalive drain cap (10000ms)',
      ' FAIL |node| packages/a/tests/long.test.ts > t',
      `Error: ${'x'.repeat(300)}`,
    ].join('\n');
    const m = assertionLines(log);
    expect(m.get('packages/a/tests/x.test.ts > s > t')).toBe(
      'AssertionError: expected 2 to be less than or equal to 1',
    );
    expect(m.get('tests/browser-unit/y.spec.ts > boots')).toBe(
      'Error: COI module-not-found-package vs its pin',
    );
    expect(m.get('parity:process/exit-lifecycle-child.case.ts')).toBe(
      'error: Error: child realm exceeded keepalive drain cap (10000ms)',
    );
    expect(m.get('packages/a/tests/long.test.ts > t')).toHaveLength(200);
  });
});

describe('linesOf: a job log as lines, never one string', () => {
  const collect = async (chunks: Uint8Array[]) => {
    const out: string[] = [];
    for await (const l of linesOf(chunks)) out.push(l);
    return out;
  };
  const enc = new TextEncoder();

  it('decodes a UTF-8 char split across chunks and keeps a last line without its newline', async () => {
    const b = enc.encode('a ›\nb');
    const at = b.indexOf(0x80); // inside the 3-byte `›`
    expect(await collect([b.slice(0, at), b.slice(at)])).toEqual(['a ›', 'b']);
  });

  it('cuts a line past LINE_MAX there, and reads the next line whole', async () => {
    const long = 'x'.repeat(LINE_MAX + 10);
    expect(
      (
        await collect([enc.encode(`${long.slice(0, 100)}`), enc.encode(`${long.slice(100)}\nok\n`)])
      ).map((l) => l.length),
    ).toEqual([LINE_MAX, 2]);
  });
});
