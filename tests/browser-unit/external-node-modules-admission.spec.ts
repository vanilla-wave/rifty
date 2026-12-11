import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { type Page, expect, test } from '@playwright/test';
import {
  bootOwner,
  closeOwner,
  execLine,
  flushOwnerDurable,
  gotoHarness,
  sealedWorkbenchFixtureUrl,
  writeOwnerFile,
} from './fixtures.ts';

interface MaterializedEntry {
  readonly rel: string;
  readonly kind: 'file' | 'symlink';
  readonly data?: string;
  readonly target?: string;
  readonly mode?: number;
}

interface OracleResult {
  readonly exit: number;
  readonly stdout: string;
}

interface ReportRow {
  readonly row: string;
  readonly nodeExit: number;
  readonly nodeOut: string;
  readonly riftyExit: number;
  readonly riftyOut: string;
}

const MS_TGZ = fileURLToPath(
  new URL('../integration/fixtures/registry/ms-2.1.3.tgz', import.meta.url),
);
const ACORN_TGZ = fileURLToPath(
  new URL('../integration/fixtures/registry/local-npx/acorn-8.15.0.tgz', import.meta.url),
);

const ENTRY_JS = "const ms = require('ms');\nprocess.stdout.write(`ms=${ms('2m')}\\n`);\n";
const EXEC_CHILD_JS = [
  "const { execSync } = require('node:child_process');",
  "const out = execSync('node entry.cjs', { encoding: 'utf8' });",
  'process.stdout.write(`exec:${out}`);',
  '',
].join('\n');
const SAMPLE_JS = 'const answer = 42;\n';
const PROJECT_PACKAGE_JSON = `${JSON.stringify(
  {
    name: 'external-admission-fixture',
    private: true,
    scripts: {
      check: 'node entry.cjs',
      parse: 'acorn sample.js --ecma2020 --compact',
    },
  },
  null,
  2,
)}\n`;
const EDITED_PACKAGE_JSON = `${JSON.stringify(
  {
    name: 'external-admission-fixture',
    private: true,
    dependencies: { ms: '2.1.3', extra: '1.0.0' },
    scripts: {
      check: 'node entry.cjs',
      edited: 'node entry.cjs',
    },
  },
  null,
  2,
)}\n`;
const STALE_LOCKFILE = `${JSON.stringify(
  {
    name: 'external-admission-fixture',
    lockfileVersion: 3,
    packages: {
      '': { name: 'external-admission-fixture', dependencies: { nonexistent: '9.9.9' } },
      'node_modules/nonexistent': { version: '9.9.9' },
    },
  },
  null,
  2,
)}\n`;
const MALFORMED_LOCKFILE = '{ not valid json\n';
const FORGED_SHADOW_LOCKFILE = `${JSON.stringify(
  {
    name: 'external-admission-fixture',
    lockfileVersion: 3,
    packages: {
      '': { name: 'external-admission-fixture' },
      'node_modules/esbuild-wasm': { version: '0.28.2' },
    },
    rifty: {
      shadowSubstitutions: {
        schemaVersion: 1,
        protocol: 'rifty.shadow-substitution.v1',
        applied: [
          {
            substitutionId: 'rifty.shadow-substitution.esbuild.v1',
            requestedName: 'esbuild',
            requestedRange: '^0.28.0',
            materialization: { installPath: 'node_modules/esbuild' },
            binding: {
              adapterId: 'rifty.runtime-adapter.esbuild.v1',
              packagePath: 'node_modules/esbuild-wasm',
            },
          },
        ],
      },
    },
  },
  null,
  2,
)}\n`;

function collectTree(rootDir: string): MaterializedEntry[] {
  const entries: MaterializedEntry[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(rootDir, full).replaceAll('\\', '/');
      const st = lstatSync(full);
      if (st.isSymbolicLink()) {
        entries.push({ rel, kind: 'symlink', target: readlinkSync(full) });
      } else if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        entries.push({
          rel,
          kind: 'file',
          data: readFileSync(full).toString('base64'),
          mode: st.mode & 0o777,
        });
      }
    }
  };
  walk(rootDir);
  return entries;
}

function unpackExternalPackages(targetRoot: string): void {
  const msDir = join(targetRoot, 'node_modules/ms');
  const acornDir = join(targetRoot, 'node_modules/acorn');
  const binDir = join(targetRoot, 'node_modules/.bin');
  mkdirSync(msDir, { recursive: true });
  mkdirSync(acornDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  execFileSync('tar', ['-xzf', MS_TGZ, '--strip-components=1', '-C', msDir]);
  execFileSync('tar', ['-xzf', ACORN_TGZ, '--strip-components=1', '-C', acornDir]);
  symlinkSync('../acorn/bin/acorn', join(binDir, 'acorn'));
}

function runHostCommand(cwd: string, command: string): OracleResult {
  const result = spawnSync('sh', ['-c', command], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, PATH: `${join(cwd, 'node_modules/.bin')}:${process.env.PATH ?? ''}` },
  });
  if (result.error) throw result.error;
  return {
    exit: result.status ?? -1,
    stdout: (result.stdout ?? '').replaceAll('\r\n', '\n'),
  };
}

function normalizeRiftyOut(raw: string, stripNpmBanner = false): string {
  const clean = stripVTControlCharacters(raw).replaceAll('\r\n', '\n');
  if (!stripNpmBanner) return clean;
  return clean
    .split('\n')
    .filter((line) => !line.startsWith('> '))
    .join('\n');
}

function buildGuestMaterializerScript(
  targets: readonly string[],
  entries: readonly MaterializedEntry[],
  extraCopyDir?: string,
  afterCode = '',
): string {
  return [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    `const targets = ${JSON.stringify(targets)};`,
    `const entries = ${JSON.stringify(entries)};`,
    'for (const target of targets) {',
    '  for (const entry of entries) {',
    '    const full = path.join(target, entry.rel);',
    '    fs.mkdirSync(path.dirname(full), { recursive: true });',
    "    if (entry.kind === 'symlink') {",
    '      try { fs.unlinkSync(full); } catch {}',
    '      fs.symlinkSync(entry.target, full);',
    '    } else {',
    "      fs.writeFileSync(full, Buffer.from(entry.data, 'base64'));",
    '      if (entry.mode !== undefined) fs.chmodSync(full, entry.mode);',
    '    }',
    '  }',
    '}',
    ...(extraCopyDir === undefined
      ? []
      : [
          `for (const name of ['package.json', 'entry.cjs', 'exec-child.cjs', 'sample.js']) {`,
          `  fs.writeFileSync(path.join(${JSON.stringify(extraCopyDir)}, name), fs.readFileSync(path.join('/home/project', name)));`,
          '}',
        ]),
    afterCode,
    '',
  ].join('\n');
}

function makeBootOptions(group: string) {
  return {
    workspaceId: 'bu-ext-admission',
    persistence: 'required' as const,
    namespace: `ext-admission-${group}-${Date.now()}`,
    plan: {
      kind: 'node-cli' as const,
      id: 'scratch',
      starterId: 'ext-admission',
      templateId: 'browser-unit:ext-admission',
      files: {
        '/package.json': PROJECT_PACKAGE_JSON,
        '/entry.cjs': ENTRY_JS,
        '/exec-child.cjs': EXEC_CHILD_JS,
        '/sample.js': SAMPLE_JS,
      },
      firstMaterialization: { kind: 'install' as const },
      entryPath: '/entry.cjs',
    },
  };
}

let hostTmp = '';
let nodeEntries: MaterializedEntry[] = [];
let oracles: Record<string, OracleResult> = {};

function createRowChecker(page: Page, reportRows: ReportRow[]) {
  return async (
    row: string,
    command: string,
    oracleKey: string,
    stripNpmBanner = false,
  ): Promise<void> => {
    const oracle = oracles[oracleKey];
    if (oracle === undefined) throw new Error(`missing oracle ${oracleKey}`);
    const run = await execLine(page, command);
    const actualOut = normalizeRiftyOut(run.out, stripNpmBanner);
    reportRows.push({
      row,
      nodeExit: oracle.exit,
      nodeOut: oracle.stdout.trim(),
      riftyExit: run.exit,
      riftyOut: actualOut.trim(),
    });
    expect.soft(run.exit, `${row}: exit (${actualOut})`).toBe(oracle.exit);
    expect.soft(actualOut, `${row}: stdout`).toBe(oracle.stdout);
  };
}

async function seedExternalTreeInGuest(
  page: Page,
  targets: readonly string[],
  extraCopyDir?: string,
  afterCode = '',
) {
  const script = buildGuestMaterializerScript(targets, nodeEntries, extraCopyDir, afterCode);
  await writeOwnerFile(page, '/scratch/_materialize.cjs', script);
  return execLine(page, 'node _materialize.cjs');
}

test.describe('COI Workbench external node_modules child-admission matrix (Node v24.16.0 oracle)', () => {
  test.beforeAll(() => {
    hostTmp = mkdtempSync(join(tmpdir(), 'rifty-ext-admission-'));
    const hostProject = join(hostTmp, 'project');
    const hostAlt = join(hostTmp, 'tmp-proj');
    mkdirSync(hostProject, { recursive: true });
    mkdirSync(hostAlt, { recursive: true });
    unpackExternalPackages(hostProject);
    unpackExternalPackages(hostAlt);
    for (const dir of [hostProject, hostAlt]) {
      writeFileSync(join(dir, 'package.json'), PROJECT_PACKAGE_JSON);
      writeFileSync(join(dir, 'entry.cjs'), ENTRY_JS);
      writeFileSync(join(dir, 'exec-child.cjs'), EXEC_CHILD_JS);
      writeFileSync(join(dir, 'sample.js'), SAMPLE_JS);
    }

    nodeEntries = collectTree(join(hostProject, 'node_modules')).map((entry) => ({
      ...entry,
      rel: `node_modules/${entry.rel}`,
    }));

    oracles = {
      'root:node': runHostCommand(hostProject, 'node entry.cjs'),
      'root:bin': runHostCommand(
        hostProject,
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
      ),
      'root:execSync': runHostCommand(hostProject, 'node exec-child.cjs'),
      'root:npm-run-check': runHostCommand(hostProject, 'npm run --silent check'),
      'root:npm-run-parse': runHostCommand(hostProject, 'npm run --silent parse'),
      'tmp:node': runHostCommand(hostAlt, 'node entry.cjs'),
      'tmp:bin': runHostCommand(
        hostAlt,
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
      ),
      'tmp:execSync': runHostCommand(hostAlt, 'node exec-child.cjs'),
      'tmp:npm-run-check': runHostCommand(hostAlt, 'npm run --silent check'),
    };

    writeFileSync(join(hostProject, 'package-lock.json'), STALE_LOCKFILE);
    oracles['stale-lock:node'] = runHostCommand(hostProject, 'node entry.cjs');
    oracles['stale-lock:execSync'] = runHostCommand(hostProject, 'node exec-child.cjs');

    writeFileSync(join(hostProject, 'package-lock.json'), MALFORMED_LOCKFILE);
    oracles['malformed-lock:node'] = runHostCommand(hostProject, 'node entry.cjs');
    oracles['malformed-lock:bin'] = runHostCommand(
      hostProject,
      './node_modules/.bin/acorn sample.js --ecma2020 --compact',
    );

    writeFileSync(join(hostProject, 'package-lock.json'), FORGED_SHADOW_LOCKFILE);
    oracles['forged-lock:node'] = runHostCommand(hostProject, 'node entry.cjs');

    rmSync(join(hostProject, 'package.json'));
    oracles['no-pkg:node'] = runHostCommand(hostProject, 'node entry.cjs');
    oracles['no-pkg:bin'] = runHostCommand(
      hostProject,
      './node_modules/.bin/acorn sample.js --ecma2020 --compact',
    );
    oracles['no-pkg:execSync'] = runHostCommand(hostProject, 'node exec-child.cjs');

    writeFileSync(join(hostProject, 'package.json'), EDITED_PACKAGE_JSON);
    oracles['edited-pkg:node'] = runHostCommand(hostProject, 'node entry.cjs');
    oracles['edited-pkg:npm-run-edited'] = runHostCommand(hostProject, 'npm run --silent edited');

    for (const [key, oracle] of Object.entries(oracles)) {
      expect(oracle.exit, `host oracle ${key} failed`).toBe(0);
    }
  });

  test.afterAll(() => {
    if (hostTmp) rmSync(hostTmp, { recursive: true, force: true });
  });

  test('admits live-writer and unstamped tarball tree at project root', async ({ page }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    let opened = false;
    try {
      await gotoHarness(page);
      await bootOwner(page, makeBootOptions('root'));
      opened = true;

      const checkRow = createRowChecker(page, reportRows);
      const liveWriteRun = await seedExternalTreeInGuest(
        page,
        ['/home/project'],
        undefined,
        [
          "const { execSync } = require('node:child_process');",
          "const nested = execSync('node entry.cjs', { encoding: 'utf8' });",
          'process.stdout.write(`during:${nested}`);',
        ].join('\n'),
      );
      const liveWriteOut = normalizeRiftyOut(liveWriteRun.out);
      reportRows.push({
        row: 'node_modules-appears-during-child',
        nodeExit: 0,
        nodeOut: `during:${oracles['root:node']!.stdout.trim()}`,
        riftyExit: liveWriteRun.exit,
        riftyOut: liveWriteOut.trim(),
      });
      expect.soft(liveWriteRun.exit, `live-writer: ${liveWriteOut}`).toBe(0);
      expect
        .soft(liveWriteOut, 'live-writer stdout')
        .toBe(`during:${oracles['root:node']!.stdout}`);

      await checkRow('root:node', 'node entry.cjs', 'root:node');
      await checkRow(
        'root:bin',
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
        'root:bin',
      );
      await checkRow('root:execSync', 'node exec-child.cjs', 'root:execSync');
      await checkRow('root:npm-run-check', 'npm run check', 'root:npm-run-check', true);
      await checkRow('root:npm-run-parse', 'npm run parse', 'root:npm-run-parse', true);
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });

  test('admits node, .bin, execSync, and npm run from /tmp outside project root', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    let opened = false;
    try {
      await gotoHarness(page);
      await bootOwner(page, makeBootOptions('tmp'));
      opened = true;

      const seeded = await seedExternalTreeInGuest(page, ['/tmp/ext-proj'], '/tmp/ext-proj');
      expect(seeded.exit, seeded.out).toBe(0);

      const checkRow = createRowChecker(page, reportRows);
      expect((await execLine(page, 'cd /tmp/ext-proj')).exit).toBe(0);
      await checkRow('tmp:node', 'node entry.cjs', 'tmp:node');
      await checkRow(
        'tmp:bin',
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
        'tmp:bin',
      );
      await checkRow('tmp:execSync', 'node exec-child.cjs', 'tmp:execSync');
      await checkRow('tmp:npm-run-check', 'npm run check', 'tmp:npm-run-check', true);
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });

  test('admits stale, malformed, and forged shadow package-lock.json trees', async ({ page }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    let opened = false;
    try {
      await gotoHarness(page);
      await bootOwner(page, makeBootOptions('locks'));
      opened = true;

      const seeded = await seedExternalTreeInGuest(page, ['/home/project']);
      expect(seeded.exit, seeded.out).toBe(0);

      const checkRow = createRowChecker(page, reportRows);

      await writeOwnerFile(page, '/scratch/package-lock.json', STALE_LOCKFILE);
      await checkRow('stale-lock:node', 'node entry.cjs', 'stale-lock:node');
      await checkRow('stale-lock:execSync', 'node exec-child.cjs', 'stale-lock:execSync');

      await writeOwnerFile(page, '/scratch/package-lock.json', MALFORMED_LOCKFILE);
      await checkRow('malformed-lock:node', 'node entry.cjs', 'malformed-lock:node');
      await checkRow(
        'malformed-lock:bin',
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
        'malformed-lock:bin',
      );

      await writeOwnerFile(page, '/scratch/package-lock.json', FORGED_SHADOW_LOCKFILE);
      await checkRow('forged-lock:node', 'node entry.cjs', 'forged-lock:node');
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });

  test('persists unstamped tree across reload and serializes concurrent first admissions', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    const bootOptions = makeBootOptions('reload');
    let opened = false;
    try {
      await gotoHarness(page);
      await bootOwner(page, bootOptions);
      opened = true;

      const seeded = await seedExternalTreeInGuest(page, ['/home/project']);
      expect(seeded.exit, seeded.out).toBe(0);

      await flushOwnerDurable(page);
      await closeOwner(page);
      opened = false;
      await page.reload();
      await expect(page.locator('#browser-unit-harness')).toHaveAttribute('data-status', 'ready');
      await bootOwner(page, bootOptions);
      opened = true;

      const concurrent = await page.evaluate(async (fixtureUrl) => {
        const fixture = await import(/* @vite-ignore */ fixtureUrl);
        const project = fixture.currentProject();
        const t1 = project.terminals.open();
        const t2 = project.terminals.open();
        const runOn = async (term: ReturnType<typeof project.terminals.open>, cmd: string) => {
          let out = '';
          const detach = term.attach((chunk: string) => {
            out += chunk;
          });
          try {
            const r = term.run(cmd);
            const exit = await r.exited;
            await r.close();
            return { exit: exit.code, out };
          } finally {
            detach();
          }
        };
        try {
          return await Promise.all([runOn(t1, 'node entry.cjs'), runOn(t2, 'node entry.cjs')]);
        } finally {
          await Promise.all([t1.close(), t2.close()]);
        }
      }, sealedWorkbenchFixtureUrl);

      for (const [idx, res] of concurrent.entries()) {
        const clean = normalizeRiftyOut(res.out);
        reportRows.push({
          row: `reload-concurrent-${idx + 1}`,
          nodeExit: 0,
          nodeOut: oracles['root:node']!.stdout.trim(),
          riftyExit: res.exit ?? -1,
          riftyOut: clean.trim(),
        });
        expect.soft(res.exit, `reload-concurrent-${idx + 1}: ${clean}`).toBe(0);
        expect
          .soft(clean, `reload-concurrent-${idx + 1} stdout`)
          .toBe(oracles['root:node']!.stdout);
      }

      const checkRow = createRowChecker(page, reportRows);
      await checkRow('reload:node', 'node entry.cjs', 'root:node');
      await checkRow(
        'reload:bin',
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
        'root:bin',
      );
      await checkRow('reload:execSync', 'node exec-child.cjs', 'root:execSync');
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });

  test('admits node, .bin, and execSync when package.json is absent', async ({ page }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    let opened = false;
    try {
      await gotoHarness(page);
      await bootOwner(page, makeBootOptions('no-pkg'));
      opened = true;

      const seeded = await seedExternalTreeInGuest(page, ['/home/project']);
      expect(seeded.exit, seeded.out).toBe(0);

      const rmPkg = await execLine(page, 'rm package.json');
      expect(rmPkg.exit, rmPkg.out).toBe(0);

      const checkRow = createRowChecker(page, reportRows);
      await checkRow('no-pkg:node', 'node entry.cjs', 'no-pkg:node');
      await checkRow(
        'no-pkg:bin',
        './node_modules/.bin/acorn sample.js --ecma2020 --compact',
        'no-pkg:bin',
      );
      await checkRow('no-pkg:execSync', 'node exec-child.cjs', 'no-pkg:execSync');
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });

  test('admits node and npm run after guest edits package.json post-install', async ({ page }) => {
    test.setTimeout(180_000);
    const reportRows: ReportRow[] = [];
    let opened = false;
    try {
      const msArchive = readFileSync(MS_TGZ);
      const msManifest = JSON.parse(
        execFileSync('tar', ['-xOzf', MS_TGZ, 'package/package.json'], { encoding: 'utf8' }),
      );
      await page.route('**/npm-registry/**', async (route) => {
        if (route.request().url().endsWith('.tgz')) {
          await route.fulfill({ body: msArchive, contentType: 'application/octet-stream' });
          return;
        }
        await route.fulfill({
          json: {
            name: 'ms',
            'dist-tags': { latest: '2.1.3' },
            versions: {
              '2.1.3': {
                ...msManifest,
                dist: {
                  tarball: new URL('./ms-2.1.3.tgz', route.request().url()).href,
                  integrity: `sha512-${createHash('sha512').update(msArchive).digest('base64')}`,
                },
              },
            },
          },
        });
      });

      await gotoHarness(page);
      await bootOwner(page, makeBootOptions('edited-pkg'));
      opened = true;

      await writeOwnerFile(
        page,
        '/scratch/package.json',
        `${JSON.stringify({ name: 'external-admission-fixture', private: true, dependencies: { ms: '2.1.3' } })}\n`,
      );
      const npmInstall = await execLine(page, 'npm install');
      expect(npmInstall.exit, npmInstall.out).toBe(0);

      const editCmd = await execLine(
        page,
        `node -e ${JSON.stringify(`require('node:fs').writeFileSync('package.json', ${JSON.stringify(EDITED_PACKAGE_JSON)})`)}`,
      );
      expect(editCmd.exit, editCmd.out).toBe(0);

      const checkRow = createRowChecker(page, reportRows);
      await checkRow('edited-pkg:node', 'node entry.cjs', 'edited-pkg:node');
      await checkRow(
        'edited-pkg:npm-run-edited',
        'npm run edited',
        'edited-pkg:npm-run-edited',
        true,
      );
    } finally {
      console.log(`[EXTERNAL-ADMISSION-TABLE] ${JSON.stringify(reportRows)}`);
      if (opened) await closeOwner(page);
    }
  });
});
