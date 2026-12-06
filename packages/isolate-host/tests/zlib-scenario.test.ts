/**
 * node:zlib goal carrier (docs/backlog/epics/node-zlib-on-every-host/map.md item 1), isolate host:
 * each step of the goal's User scenario run by the sandbox (`exec`) over the same files as live
 * `node <step>` on this runner: stdout, stderr, exit code and the output's bytes equal Node's
 * (ADR-0573 unit 3, isolate half). Browser-host twins (still pinned): tests/browser-unit, tests/no-coi
 * `zlib-scenario.spec.ts`.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { inSandbox } from './package-closure.ts';
import {
  type OracleStep,
  STEPS,
  type StepId,
  browserMasks,
  observed,
  outPath,
  pinOf,
  runOracle,
} from './zlib-scenario.ts';

let oracle: ReadonlyMap<StepId, OracleStep>;
beforeAll(() => {
  oracle = runOracle();
}, 120_000);

describe('node:zlib goal scenario vs Node (isolate host)', () => {
  for (const step of STEPS) {
    it(`${step.id} ${step.title} = Node`, { timeout: 120_000 }, async () => {
      const s = oracle.get(step.id);
      if (s === undefined) throw new Error(`no oracle for ${step.id}`);
      const rifty = pinOf(observed(await inSandbox(new Map(s.files), step.program, outPath(step))));
      expect(rifty).toEqual(pinOf(observed(s.node)));
    });
  }
});

// External review of PR #453 (B1): a pin that kept one stderr line let these pass.
describe('a pin holds the whole stderr', () => {
  const base = {
    exitCode: 1,
    stdout: '',
    stderr: 'NotImplementedError: Not implemented: zlib.x (why)\n    at f (/workspace/a.js:1:1)\n',
    output: null,
  };
  it('an extra stderr line changes it', () => {
    expect(pinOf({ ...base, stderr: `unexpected stderr\n${base.stderr}` })).not.toEqual(
      pinOf(base),
    );
  });
  it('a message line after the first changes it', () => {
    const stderr = base.stderr.replace('(why)\n', '(why)\nCHANGED ERROR DETAIL\n');
    expect(pinOf({ ...base, stderr })).not.toEqual(pinOf(base));
  });
});

// External review of PR #453, round 2: the browser masks hide only rifty's own frames and locations.
describe('browserMasks', () => {
  const root = '/r/rifty';
  const at = (origin: string, rest: string) => `${origin}/@fs${root}/packages/${rest}`;
  const dev = 'http://localhost:5341';
  const sdk = 'http://127.0.0.1:5441';
  const lines = {
    message: 'NotImplementedError: Not implemented: zlib.x (why)',
    riftyTop: `    at Object.x (${at(dev, 'runtime-js/src/builtins/zlib.ts:6:9')})`,
    guest: '    at eval (/tmp/z2/node_modules/a/b.js:89:52)',
    evalAt: `    at eval (eval at <anonymous> (${at(dev, 'runtime-js/src/builtins/vm/index.ts:20:25')}), <anonymous>:1:5)`,
    nonFrame: `    at diagnostic (${at(dev, 'NOT-A-FRAME')}`,
    riftyRun: `    at compileCjsSource (${at(sdk, 'runtime-js/src/module-loader/cjs.ts:1426:6')})\n    at ${at(sdk, 'runtime-js/src/module-loader/cjs.ts:1465:7')}`,
    uncaught: `Uncaught NotImplementedError: x (${at(dev, 'runtime-js/src/builtins/zlib.ts:11')})`,
    elsewhere: '    at f (http://localhost:5341/@fs/elsewhere/packages/x.ts:1:1)',
  };
  const out = pinOf(
    { exitCode: 1, stdout: '', stderr: `${Object.values(lines).join('\n')}\n`, output: null },
    browserMasks(root),
  ).stderr.split('\n');
  it("collapses each run of rifty's own frames into one line", () => {
    expect([out[1], out[5]]).toEqual(['    at <rifty frames>', '    at <rifty frames>']);
  });
  it('keeps a guest frame', () => expect(out[2]).toBe(lines.guest));
  it('keeps an `eval at` frame, its rifty origin line-masked', () => {
    expect(out[3]).toBe(
      '    at eval (eval at <anonymous> (<dev-server>/packages/runtime-js/src/builtins/vm/index.ts:<line>), <anonymous>:1:5)',
    );
  });
  it('keeps a line that is not a frame', () => {
    expect(out[4]).toBe('    at diagnostic (<dev-server>/packages/NOT-A-FRAME');
  });
  it("masks a rifty location's line outside frames, keeps a URL outside this checkout", () => {
    expect(out.slice(6)).toEqual([
      'Uncaught NotImplementedError: x (<dev-server>/packages/runtime-js/src/builtins/zlib.ts:<line>)',
      lines.elsewhere,
      '',
    ]);
  });
  it('rewrites nothing else', () => expect(out[0]).toBe(lines.message));
});
