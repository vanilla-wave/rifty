// WPT structured-clone files (tests/wpt/fixtures) in live Node and in the guest with a candidate
// installed as the global (`structuredClone = __probeSC` before the harness). From the repo root:
//   node <dir>/run-wpt.mjs [--candidate <name>] [--json out]
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preludeOf } from './prelude.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../../..');
const { wptFile, inNode, parseReport, differences } = await import(
  pathToFileURL(join(root, 'tests/wpt/harness.ts')).href
);
const { createSandbox } = await import(
  pathToFileURL(join(root, 'packages/isolate-host/dist/index.js')).href
);
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const candidate = opt('--candidate', 'native');
const FILES = [
  'html/webappapis/structured-clone/structured-clone.any.js',
  'html/infrastructure/safe-passing-of-structured-data/messagechannel.any.js',
  'html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/no-coop-coep.https.any.js',
  'html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/serialization-via-notifications-api.any.js',
];
const prelude = await preludeOf(candidate);
const install =
  candidate === 'native' ? '' : `${prelude}\nglobalThis.structuredClone = globalThis.__probeSC;\n`;
const out = {};
for (const test of FILES) {
  const file = wptFile(test);
  const node = inNode(file);
  const sb = await createSandbox();
  let guest;
  try {
    await sb.writeFile('t.cjs', install + file);
    guest = parseReport(
      await sb.exec('t.cjs', { timeoutMs: 180_000, maxOutputBytes: 64 * 2 ** 20 }),
    );
  } finally {
    await sb.destroy();
  }
  const count = (r) =>
    r.subtests.reduce(
      (a, s) => {
        a[s.status] = (a[s.status] ?? 0) + 1;
        return a;
      },
      {
        harness: r.harness,
      },
    );
  const diff = differences(node, guest, []);
  out[test] = { node: count(node), guest: count(guest), differ: diff.length, diffs: diff };
  console.log(
    test,
    JSON.stringify(out[test].node),
    JSON.stringify(out[test].guest),
    'differ',
    diff.length,
  );
  for (const d of diff.slice(0, Number(opt('--show', '8'))))
    console.log('   ', JSON.stringify(d).slice(0, 300));
}
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(out, null, 1));
