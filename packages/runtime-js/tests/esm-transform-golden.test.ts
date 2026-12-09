/**
 * The ES module transform's output over the import-binding corpus and the top-level-await rows,
 * hashed per module: a change to it shows in the snapshot diff, by module. Recorded on `main`
 * 6bfbb30 before the edit model (`esm-edits.ts`); `vitest -u` re-records an intended change.
 * A hash hides the output: a re-record's PR lists each changed module with its `transformEsm`
 * output before and after (base vs head), and why.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { unsettledTlaPrograms } from '../../../tests/browser-unit/fixtures/unsettled-tla-programs.ts';
import asiCase from '../../../tools/node-parity-runner/cases/modules/esm-import-binding-asi.case.ts';
import { corpusFiles } from '../../../tools/node-parity-runner/cases/modules/esm-import-binding-corpus-files.ts';
import { CORPUS } from '../../../tools/node-parity-runner/cases/modules/esm-import-binding-corpus.ts';
import { transformEsm } from '../src/module-loader/esm-ast.ts';
import { ROWS } from '../src/module-loader/esm-unsettled-report-rows.test-fixture.ts';

/** Modules by snapshot group: the corpus per import kind (its shared modules apart), the rest. */
function groups(): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const add = (group: string, prefix: string, files: Readonly<Record<string, string>>) => {
    for (const [name, source] of Object.entries(files)) {
      if (!name.endsWith('.mjs')) continue;
      const g = group === 'corpus' ? `corpus-${KIND.exec(name)?.[1] ?? 'shared'}` : group;
      if (!out.has(g)) out.set(g, new Map());
      out.get(g)?.set(`${prefix}${name}`, source);
    }
  };
  const corpus = corpusFiles(CORPUS);
  add('corpus', '', { ...corpus.files, 'entry.mjs': corpus.mjsEntry });
  add('asi', '', { ...(asiCase.setup?.files ?? {}), 'main.mjs': asiCase.code });
  for (const row of ROWS) add('unsettled-report', `${row.name}/`, row.files);
  for (const program of unsettledTlaPrograms)
    add('unsettled-programs', `${program.name}/`, program.files);
  return out;
}
const KIND = /-(named|default|namespace|aliased)[-.]/;

/** Everything the transform returns, marked and (with a top-level await) unmarked, or its throw. */
function outcome(source: string, id: string): string {
  const run = (mark: boolean) => {
    try {
      const r = transformEsm(source, id, mark);
      const explicitNames = [...r.linkedExports.explicitNames];
      return { ...r, linkedExports: { ...r.linkedExports, explicitNames } };
    } catch (err) {
      return { throws: String(err) };
    }
  };
  const marked = run(true);
  const runs =
    'hasTopLevelAwait' in marked && marked.hasTopLevelAwait ? [marked, run(false)] : [marked];
  return createHash('sha256').update(JSON.stringify(runs)).digest('hex').slice(0, 20);
}

describe('ES module transform output', () => {
  for (const [group, modules] of groups()) {
    it(`is the recorded one, module by module: ${group}`, async () => {
      const hashes: Record<string, string> = {};
      for (const [name, source] of modules) hashes[name] = outcome(source, `/work/${name}`);
      await expect(`${JSON.stringify(hashes, null, 2)}\n`).toMatchFileSnapshot(
        `./__snapshots__/esm-transform-golden/${group}.json`,
      );
    });
  }
});
