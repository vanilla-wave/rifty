import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import main from './streams-before-exit-main.json' with { type: 'json' };
import { runBeforeExit } from './streams-before-exit.ts';

describe('a Readable before the exit behaves as on main (PR #486)', () => {
  it('every generated program', async () => {
    const here = await runBeforeExit({ runCode });
    const recorded = main as Readonly<Record<string, string>>;
    expect(Object.keys(here).sort()).toEqual(Object.keys(recorded).sort());
    const differ = Object.keys(recorded).filter((id) => here[id] !== recorded[id]);
    expect(differ.map((id) => ({ id, main: recorded[id], here: here[id] }))).toEqual([]);
  }, 300_000);
});
