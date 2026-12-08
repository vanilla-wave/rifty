/**
 * Native lightningcss oracle for the COI range twin (`tests/browser-unit/lightningcss-twin-parity.spec.ts`):
 * for each version of the evidence set (`lightningcss-verified.json`), `npm install lightningcss@V`
 * (native binding, npm 11.17.0) on this Node, run the parity probe, record its result.
 * `tsx tools/shadow-registry/tools/generate-lightningcss-native-oracle.ts` (upstream: D-004).
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
