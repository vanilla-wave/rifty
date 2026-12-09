/**
 * Node oracle of `vite-build-failure-containment.fault.spec.ts` (#565): the scenario lock's
 * package.json resolved fresh by npm 11.17.0 (every pin of the committed rifty lock must match, else
 * the oracle describes another tree), the spec's 256-module chain ending in a missing import, then
 * `vite build` twice on this Node; status, diagnostic and dist recorded.
 * `pnpm exec tsx tests/browser-unit/fixtures/vite8-unresolved-import-node-oracle.ts` (upstream: D-004).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_VITE8_CONFIG_JS } from '../../../apps/playground/src/vite-project-policy.ts';
import { registryUpstream } from '../../../tools/registry/src/registry-mode.ts';

const NPM = 'npm@11.17.0';
const SCENARIO = 'bu-vite-8.4.1';
const RUNS = 2;
const fixture = {
  moduleCount: 256,
  missingSpecifier: './issue-247-item-5-missing.js',
  importer: 'src/chain/255.js',
};
const scenarioDir = fileURLToPath(new URL(`../../registry-locks/${SCENARIO}/`, import.meta.url));
const out = fileURLToPath(new URL('./vite8-unresolved-import-node-oracle.json', import.meta.url));

const root = mkdtempSync(join(tmpdir(), 'rifty-vite8-unresolved-oracle-'));
try {
  writeFileSync(join(root, 'package.json'), readFileSync(join(scenarioDir, 'package.json')));
  execFileSync(
    'npx',
    [
      '-y',
      NPM,
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      `--registry=${registryUpstream(process.env)}`,
    ],
    { cwd: root, stdio: 'ignore' },
  );
  type Lock = { packages: Record<string, { version?: string }> };
  const npmLock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Lock;
  const riftyLock = JSON.parse(
    readFileSync(join(scenarioDir, 'package-lock.json'), 'utf8'),
  ) as Lock;
  for (const [path, entry] of Object.entries(riftyLock.packages)) {
    if (path === '' || path.startsWith('node_modules/lightningcss-wasm')) continue; // the twin
    if (npmLock.packages[path]?.version !== entry.version)
      throw new Error(
        `${SCENARIO}: npm pins ${path}@${npmLock.packages[path]?.version}, the lock ${entry.version}`,
      );
  }
  mkdirSync(join(root, 'src/chain'), { recursive: true });
  writeFileSync(
    join(root, 'index.html'),
    '<div id="app"></div><script type="module" src="/src/main.js"></script>',
  );
  writeFileSync(
    join(root, 'src/main.js'),
    "import { value } from './chain/0.js';\n\ndocument.getElementById('app').textContent = String(value);\n",
  );
  writeFileSync(join(root, 'vite.config.js'), DEFAULT_VITE8_CONFIG_JS);
  for (let index = 0; index < fixture.moduleCount; index += 1) {
    const next = index + 1;
    writeFileSync(
      join(root, `src/chain/${String(index)}.js`),
      next === fixture.moduleCount
        ? `import '${fixture.missingSpecifier}';\nexport const value = 1;\n`
        : `import { value as next } from './${String(next)}.js';\nexport const value = next + 1;\n`,
    );
  }
  const results = Array.from({ length: RUNS }, () => {
    const run = spawnSync('npx', ['vite', 'build'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
    });
    const output = `${run.stdout}${run.stderr}`;
    const line = /\[([A-Z_]+)\] ([^\n]+)/u.exec(output);
    return {
      exitCode: run.status,
      diagnosticCode: line?.[1] ?? null,
      diagnostic: line?.[2] ?? null,
      diagnosticOccurrences: output.match(/\[UNRESOLVED_IMPORT\]/gu)?.length ?? 0,
      distEntries: existsSync(join(root, 'dist')) ? ['dist'] : [],
    };
  });
  if (JSON.stringify(results[0]) !== JSON.stringify(results.at(-1)))
    throw new Error(`Node differs between runs: ${JSON.stringify(results)}`);
  const version = (name: string) => npmLock.packages[`node_modules/${name}`]?.version;
  const oracle = {
    environment: {
      node: process.version,
      npm: NPM,
      vite: version('vite'),
      rolldown: version('rolldown'),
    },
    fixture,
    command: 'CI=1 NO_COLOR=1 vite build',
    runs: RUNS,
    result: results[0],
  };
  writeFileSync(out, `${JSON.stringify(oracle, null, 2)}\n`);
  console.log(
    `${SCENARIO}: ${JSON.stringify(oracle.environment)} ${JSON.stringify(oracle.result)}`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
