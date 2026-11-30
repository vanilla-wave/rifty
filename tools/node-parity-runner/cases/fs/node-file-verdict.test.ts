// `nodeFileVerdict` (the Workbench/SDK `node-file-parity` rows' assertion): a row declared «Node races»
// (`nodeRaces`) asserts nothing about Node — with Node's output equal to rifty's pin it passes — while
// a pinned row without it fails there («pinned row equals Node»).
import { describe, expect, it } from 'vitest';
import {
  type NodeFileOutcome,
  builtinPrograms,
  nodeFilePins,
  nodeFileVerdict,
} from '../../../../tests/browser-unit/fixtures/node-file-programs.ts';

const program = (name: string) => {
  const found = builtinPrograms.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no program ${name}`);
  return found;
};
const pinned = (name: string) => nodeFilePins['no-COI'][name] as NodeFileOutcome;

describe("nodeFileVerdict with Node giving rifty's pinned line", () => {
  it('a row whose Node races passes', () => {
    const name = 'fs-signal-too-late-sibling-rejection';
    expect(program(name).nodeRaces).toBeDefined();
    const verdict = () =>
      nodeFileVerdict(expect, 'no-COI', {
        program: program(name),
        expected: pinned(name),
        actual: pinned(name),
      });
    expect(verdict).not.toThrow();
  });
  it('a pinned row without it fails', () => {
    const name = 'fs-signal-too-late-write-immediate';
    const row = { ...program(name), nodeStdout: undefined };
    expect(row.nodeRaces).toBeUndefined();
    const verdict = () =>
      nodeFileVerdict(expect, 'no-COI', {
        program: row,
        expected: pinned(name),
        actual: pinned(name),
      });
    expect(verdict).toThrow(/pinned row equals Node/u);
  });
});
