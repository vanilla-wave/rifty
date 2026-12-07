/**
 * A rejection made while the run lives whose report reaches the guest only after its drain
 * ended (`NATURAL_EXIT`): isolated-vm reports a rejection made in one of V8's own tasks
 * (async `WebAssembly.compile` completion) only at the next isolated-vm task's end, which
 * can come after the drain's last tick. The embedder holds the reports to pin that order;
 * the run's result must be Node's, which processed the rejection before its exit.
 */
import { describe, expect, it } from 'vitest';
import { type Row, parityView } from '../../isolate-host/tests/corpus.ts';
import { nodeEval } from '../../isolate-host/tests/support.ts';
import { drive } from './snapshot-support.ts';

const ROWS: readonly Row[] = [
  { label: 'reject', code: "Promise.reject(new Error('late'))", evalError: true },
  { label: 'async throw', code: "(async () => { throw new Error('late') })()", evalError: true },
  {
    label: 'an unhandledRejection listener',
    code: "process.on('unhandledRejection', (r) => console.log('UR', r.message)); Promise.reject(new Error('late'))",
  },
];

describe("an unhandled rejection reported after the drain's end (ADR-0557 dated line 2026-11-29)", () => {
  for (const row of ROWS) {
    it(row.label, async () => {
      const [, ran] = await drive([
        { op: 'isolate' },
        { op: 'run', code: row.code, holdRejections: true },
      ]);
      const raw = await nodeEval(row.code);
      const outcome = {
        stdout: ran?.stdout ?? '',
        stderr: ran?.stderr ?? '',
        exitCode: ran?.exitCode ?? -1,
      };
      // `held`: the report really arrived after the run reached its natural exit.
      expect({ held: ran?.held, ...parityView(row, outcome) }).toEqual({
        held: { count: 1, settled: 'isolate-host:natural-exit' },
        ...parityView(row, { stdout: raw.stdout, stderr: raw.stderr, exitCode: raw.code }),
      });
    }, 120_000);
  }
});
