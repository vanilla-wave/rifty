import { spawnSync } from 'node:child_process';
// node run.mjs <work dir> [--json out.json]: every case of cases.mjs as `<id>.mjs` (run directly) and
// `<id>.cjs` (`require('./<id>.mjs')`), in live Node (`node <file>`) and in one isolate-host sandbox
// (`exec`); prints a table row per case and form: `= Node`, `loud` (the guest exits non-zero, or
// a recorded step throws in the guest only) or `silent` (any other difference: the guest runs on
// with another value, or past Node's throw). Needs `pnpm --filter @riftydev/isolate-host build`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SHADOW, WRITE, footer, header } from './cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { createSandbox } = await import(
  pathToFileURL(join(here, '../../../../../packages/isolate-host/dist/index.js')).href
);
const work = process.argv[2];
const jsonAt = process.argv.indexOf('--json');
mkdirSync(work, { recursive: true });
const sb = await createSandbox();
const put = async (name, text) => {
  writeFileSync(join(work, name), text);
  await sb.writeFile(name, text);
};
await put('x.mjs', "export const x = 'IMPORT';\n");
const rows = [];
let i = 0;
for (const [group, cases] of [
  ['S-a', SHADOW],
  ['S-b', WRITE],
])
  for (const [title, body] of Object.entries(cases)) {
    const id = `c${String(i++).padStart(2, '0')}`;
    await put(`${id}.mjs`, header + body + footer);
    await put(`${id}.cjs`, `require('./${id}.mjs');\n`);
    for (const file of [`${id}.mjs`, `${id}.cjs`]) {
      const n = spawnSync(process.execPath, [file], { cwd: work, encoding: 'utf8' });
      const g = await sb.exec(file, { timeoutMs: 30_000 });
      const first = (s) => s.split('\n').find((l) => /Error/.test(l)) ?? '';
      // Per recorded key: the guest throwing where Node returns is loud; any other difference with
      // the guest at exit 0 is silent.
      const keys = (s) =>
        new Map(
          s
            .trim()
            .split(' ')
            .map((t) => [t.split(/[=!]/)[0], t]),
        );
      const [nk, gk] = [keys(n.stdout), keys(g.stdout)];
      const throwsOnlyInGuest = [...gk].some(([k, t]) => t.includes('!') && nk.get(k) !== t);
      const verdict =
        n.status === g.exitCode && n.stdout === g.stdout
          ? '= Node'
          : g.exitCode !== 0 || throwsOnlyInGuest
            ? 'loud'
            : 'silent';
      const row = {
        group,
        title,
        file,
        verdict,
        node: n.status ? `exit ${n.status}: ${first(n.stderr)}` : n.stdout.trim(),
        guest: g.exitCode ? `exit ${g.exitCode}: ${first(g.stderr)}` : g.stdout.trim(),
      };
      rows.push(row);
      console.log(
        `${group} | ${title} | ${file.endsWith('.cjs') ? 'require(esm)' : '.mjs'} | ${verdict} | ${row.node} | ${row.guest}`,
      );
    }
  }
await sb.destroy();
if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], `${JSON.stringify(rows, null, 1)}\n`);
