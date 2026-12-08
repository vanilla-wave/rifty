/**
 * Native lightningcss oracle for the COI range twin (`tests/browser-unit/lightningcss-twin-parity.spec.ts`):
 * for each version of the evidence set (`lightningcss-verified.json`), `npm install lightningcss@V`
 * (native binding, npm 11.17.0) on this Node, run the parity probe, record its result.
 * `tsx tools/shadow-registry/tools/generate-lightningcss-native-oracle.ts` (upstream: D-004).
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registryUpstream } from '../../registry/src/registry-mode.ts';

const NPM = 'npm@11.17.0';
const probeDir = fileURLToPath(
  new URL('../../../tests/browser-unit/fixtures/lightningcss-parity/', import.meta.url),
);
const versions = JSON.parse(
  readFileSync(new URL('../lightningcss-verified.json', import.meta.url), 'utf8'),
) as readonly string[];

const oracle: Record<string, unknown> = {};
for (const version of versions) {
  const root = mkdtempSync(join(tmpdir(), 'rifty-lightningcss-oracle-'));
  try {
    cpSync(join(probeDir, 'probe.cjs'), join(root, 'probe.cjs'));
    cpSync(join(probeDir, 'src'), join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{"name":"lightningcss-oracle","private":true}\n');
    execFileSync(
      'npx',
      [
        '-y',
        NPM,
        'install',
        '--no-audit',
        '--no-fund',
        `--registry=${registryUpstream(process.env)}`,
        `lightningcss@${version}`,
      ],
      { cwd: root, stdio: 'ignore' },
    );
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, { version: string; integrity: string }>;
    };
    const native = Object.entries(lock.packages)
      // installed only: the package and the binding this host loads
      .filter(
        ([path]) =>
          /^node_modules\/lightningcss(-[a-z0-9-]+)?$/.test(path) && existsSync(join(root, path)),
      )
      .map(
        ([path, entry]) =>
          `${path.slice('node_modules/'.length)}@${entry.version} ${entry.integrity}`,
      );
    execFileSync(process.execPath, ['probe.cjs'], { cwd: root, stdio: 'inherit' });
    oracle[version] = {
      node: process.version,
      npm: NPM,
      native,
      result: JSON.parse(readFileSync(join(root, 'lightningcss-result.json'), 'utf8')),
    };
    console.log(`lightningcss@${version}: ${native.join(', ')}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
writeFileSync(join(probeDir, 'native-oracle.json'), `${JSON.stringify(oracle, null, 2)}\n`);

// Vite 8.4.1 build with real CSS (`tests/browser-unit/vite-css-build.spec.ts`): npm resolves the
// scenario's package.json fresh, every pin the committed rifty lock records must match (else the
// oracle would describe another tree), then `vite build` on this Node; the dist files are recorded.
const scenario = 'bu-vite-8.4.1';
const viteDir = fileURLToPath(
  new URL('../../../tests/browser-unit/fixtures/vite-css-build/', import.meta.url),
);
const scenarioDir = fileURLToPath(
  new URL(`../../../tests/registry-locks/${scenario}/`, import.meta.url),
);
const viteRoot = mkdtempSync(join(tmpdir(), 'rifty-vite-css-oracle-'));
try {
  cpSync(viteDir, viteRoot, { recursive: true });
  cpSync(join(scenarioDir, 'package.json'), join(viteRoot, 'package.json'));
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
    { cwd: viteRoot, stdio: 'ignore' },
  );
  type Lock = { packages: Record<string, { version?: string; riftyShadowRecipe?: string }> };
  const npmLock = JSON.parse(readFileSync(join(viteRoot, 'package-lock.json'), 'utf8')) as Lock;
  const riftyLock = JSON.parse(
    readFileSync(join(scenarioDir, 'package-lock.json'), 'utf8'),
  ) as Lock;
  for (const [path, entry] of Object.entries(riftyLock.packages)) {
    if (path === '' || path.startsWith('node_modules/lightningcss-wasm')) continue; // the twin
    if (npmLock.packages[path]?.version !== entry.version)
      throw new Error(
        `${scenario}: npm pins ${path}@${npmLock.packages[path]?.version}, the lock ${entry.version}`,
      );
  }
  const build = execFileSync('npx', ['vite', 'build'], {
    cwd: viteRoot,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NO_COLOR: '1' },
  });
  const listing = (dir: string): string[] =>
    readdirSync(join(viteRoot, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? listing(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  const version = (name: string) => npmLock.packages[`node_modules/${name}`]?.version;
  writeFileSync(
    join(viteDir, 'node-oracle.json'),
    `${JSON.stringify(
      {
        environment: {
          node: process.version,
          npm: NPM,
          vite: version('vite'),
          rolldown: version('rolldown'),
          lightningcss: version('lightningcss'),
        },
        command: 'CI=1 NO_COLOR=1 vite build',
        dist: Object.fromEntries(
          listing('dist')
            .sort()
            .map((path) => [path, readFileSync(join(viteRoot, path), 'utf8')]),
        ),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`${scenario}: ${build.trim().split('\n').at(-1)}`);
} finally {
  rmSync(viteRoot, { recursive: true, force: true });
}
