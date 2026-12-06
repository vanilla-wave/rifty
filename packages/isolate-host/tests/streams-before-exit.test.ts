import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import ticks from './streams-before-exit-ticks.json' with { type: 'json' };
import { runBeforeExit } from './streams-before-exit.ts';

/**
 * Until a process is exiting a stream of the isolate behaves as live Node's, program by program; the
 * pinned ones are what live Node gives with rifty's tick order (`fixtures/rifty-ticks.cjs`), each
 * with its value, owner `runtime-js/next-tick-order-as-node`.
 */
/** Live Node, with or without rifty's ticks: a batch that does not end with 0 and a clean stderr is red. */
const node = (args: readonly string[]) => ({
  runCode: (code: string) =>
    new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((done, fail) => {
      execFile(
        process.execPath,
        [...args, '-e', code],
        { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120_000 },
        (error, stdout, stderr) => {
          if (error === null && stderr === '') done({ stdout, stderr, exitCode: 0 });
          else fail(new Error(`node ${args.join(' ')}: exit ${error?.code}\n${stderr}`));
        },
      );
    }),
});
const RIFTY_TICKS = fileURLToPath(new URL('./fixtures/rifty-ticks.cjs', import.meta.url));
/** Not the core: rifty's inspect shows no symbol key (`runtime-js/inspect-default-format-gaps`). */
const INSPECT = 'shape/inspected';

it(
  'streams before exit behave as in live Node (2629 programs, 118 by tick order)',
  {
    timeout: 600_000,
  },
  async () => {
    const oracle = await runBeforeExit(node([]));
    const ticking = await runBeforeExit(node(['--require', RIFTY_TICKS]));
    const here = await runBeforeExit({ runCode });
    const ids = Object.keys(oracle).sort();
    expect(Object.keys(here).sort()).toEqual(ids);
    expect(ids).toHaveLength(2629);
    const differ = ids.filter((id) => here[id] !== oracle[id] && id !== INSPECT);
    expect(Object.fromEntries(differ.map((id) => [id, here[id]]))).toEqual(ticks);
    expect(Object.fromEntries(differ.map((id) => [id, ticking[id]]))).toEqual(ticks);
    expect(here[INSPECT]).toBe(
      'ReadableState { highWaterMark: 65536, buffer: [], bufferIndex: 0, length: 0, pipes: [], awaitDrainWriters: null }',
    );
    expect(oracle[INSPECT]).toContain('Symbol(kState)');
  },
);
