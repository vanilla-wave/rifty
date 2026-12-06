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

/**
 * Step 1's stop is not zlib's: archiver-utils 2.1.0 builds each string part with `new Buffer(string)`,
 * which rifty's Buffer reads as a length (backlog runtime-js/buffer-legacy-constructor), so exceljs's
 * nine XML parts given as strings are stored empty; its one streamed part, the deflated sheet, is
 * Node's bytes (checked below). Pinned whole, measured 2026-12-06.
 */
const PINS: Partial<Record<StepId, ReturnType<typeof pinOf>>> = {
  '1': {
    exitCode: 0,
    stdout:
      'out/out.xlsx 106894 d49a1dfca651f0fcbf52c9eee9670245f661ddd5764b8e1be70335d69146c15a\n',
    stderr: '',
    output: 'd49a1dfca651f0fcbf52c9eee9670245f661ddd5764b8e1be70335d69146c15a',
  },
};

/** A zip's entries from its central directory: name → compressed bytes. */
function zipEntries(zip: Uint8Array): Map<string, Buffer> {
  const b = Buffer.from(zip);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entries = new Map<string, Buffer>();
  for (let at = b.readUInt32LE(eocd + 16), i = 0; i < b.readUInt16LE(eocd + 10); i++) {
    const [size, nameLen] = [b.readUInt32LE(at + 20), b.readUInt16LE(at + 28)];
    const local = b.readUInt32LE(at + 42);
    const name = b.toString('utf8', at + 46, at + 46 + nameLen);
    const data = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    entries.set(name, b.subarray(data, data + size));
    at += 46 + nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return entries;
}

let oracle: ReadonlyMap<StepId, OracleStep>;
beforeAll(() => {
  oracle = runOracle();
}, 120_000);

describe('node:zlib goal scenario vs Node (isolate host)', () => {
  for (const step of STEPS) {
    const verdict = PINS[step.id] ? 'pinned: runtime-js/buffer-legacy-constructor' : '= Node';
    it(`${step.id} ${step.title} ${verdict}`, { timeout: 120_000 }, async () => {
      const s = oracle.get(step.id);
      if (s === undefined) throw new Error(`no oracle for ${step.id}`);
      const run = await inSandbox(new Map(s.files), step.program, outPath(step));
      const rifty = pinOf(observed(run));
      const pin = PINS[step.id];
      if (pin === undefined) return expect(rifty).toEqual(pinOf(observed(s.node)));
      expect(rifty).toEqual(pin);
      expect(rifty, 'the pin is a gap against live Node').not.toEqual(pinOf(observed(s.node)));
      const sheet = 'xl/worksheets/sheet1.xml';
      const deflated = zipEntries(run.file as Uint8Array).get(sheet);
      expect(deflated?.length).toBe(105592);
      expect(deflated?.equals(zipEntries(s.node.file as Uint8Array).get(sheet) as Buffer)).toBe(
        true,
      );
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
