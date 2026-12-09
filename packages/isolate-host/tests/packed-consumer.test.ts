/**
 * I6 consumer install (goal isolate-host-run-code, scenario step 1): the packed
 * tarball installs into a Node project by the README's install line and runCode
 * works under plain `node` (no flags).
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, inject, it } from 'vitest';
import { registryLock } from '../../../tests/registry-locks/locks.ts';
import { childOut } from './support.ts';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'isolate-host-consumer-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/**
 * The app the README's install line runs in; returns that line's npm flags.
 * Lock mode (ADR-0586): `npm ci` of the committed lock of the package's own registry
 * deps through the lane route (global-setup.ts), so the install line asks no packument.
 * Live (nightly): a clean project resolving them fresh, as the user gets it.
 */
async function consumerApp(app: string): Promise<string[]> {
  mkdirSync(app, { recursive: true });
  const flags = ['--no-audit', '--no-fund'];
  const lock = registryLock('isolate-host-consumer');
  if (lock === undefined) {
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
    );
    return flags;
  }
  const registry = inject('consumerRegistry');
  if (registry === undefined) throw new Error('lock mode: global-setup.ts started no route');
  const scenario = new URL('../../../tests/registry-locks/isolate-host-consumer/', import.meta.url);
  // A fresh cache: every tarball comes through the route, none from the host's.
  flags.push('--registry', registry, '--cache', join(work, 'npm-cache'));
  writeFileSync(join(app, 'package.json'), readFileSync(new URL('package.json', scenario)));
  writeFileSync(join(app, 'package-lock.json'), lock);
  await childOut('npm', ['ci', ...flags], { cwd: app });
  return flags;
}

it('packed tarball installs and runs under plain node', async () => {
  const packDir = join(work, 'pack');
  await childOut('pnpm', ['pack', '--pack-destination', packDir], { cwd: PACKAGE_DIR });
  const tarball = readdirSync(packDir).find((f) => f.endsWith('.tgz'));
  expect(tarball).toBeDefined();
  const app = join(work, 'app');
  await childOut(
    'npm',
    ['install', ...(await consumerApp(app)), join(packDir, tarball as string)],
    {
      cwd: app,
    },
  );
  // The README's own install line and usage snippet, not a test-local variant.
  const readme = readFileSync(join(PACKAGE_DIR, 'README.md'), 'utf8');
  expect(readme).toContain(`npm install /path/to/${tarball}`);
  const snippet = /```js\n([\s\S]*?)```/.exec(readme)?.[1];
  expect(snippet).toContain("import { runCode } from '@riftydev/isolate-host';");
  writeFileSync(
    join(app, 'main.js'),
    `${snippet}\nconst root = await import('@riftydev/isolate-host');\nconsole.log(JSON.stringify({ stdout, stderr, exitCode, exports: Object.keys(root) }));\n`,
  );
  const out = await childOut(process.execPath, ['main.js'], {
    cwd: app,
    env: { PATH: process.env.PATH ?? '' },
  });
  expect(JSON.parse(out)).toEqual({
    stdout: '42\n',
    stderr: '',
    exitCode: 0,
    exports: ['createSandbox', 'poolReruns', 'registerTemplate', 'runCode'],
  });
}, 240_000);

it('the packed tarball runs the README sandbox snippet (ADR-0568)', async () => {
  // Reuses the install of the previous case when present; installs otherwise.
  const app = join(work, 'app');
  const packDir = join(work, 'pack');
  const tarball = readdirSync(packDir).find((f) => f.endsWith('.tgz'));
  expect(tarball).toBeDefined();
  const readme = readFileSync(join(PACKAGE_DIR, 'README.md'), 'utf8');
  const snippet = [...readme.matchAll(/```js\n([\s\S]*?)```/g)]
    .map((m) => m[1] as string)
    .find((s) => s.includes('createSandbox'));
  expect(snippet).toContain("import { createSandbox } from '@riftydev/isolate-host';");
  // The snippet's contract: it leaves `result` (the fixed run) and `pdf` (the bytes it read).
  writeFileSync(
    join(app, 'sandbox.js'),
    `${snippet}\nconsole.log(JSON.stringify({ result, pdf: Buffer.from(pdf).toString('latin1').slice(0, 8) }));\n`,
  );
  const out = await childOut(process.execPath, ['sandbox.js'], {
    cwd: app,
    env: { PATH: process.env.PATH ?? '' },
  });
  expect(JSON.parse(out)).toEqual({
    result: { stdout: expect.any(String), stderr: '', exitCode: 0 },
    pdf: '%PDF-1.4',
  });
}, 240_000);

it('the packed tarball gives runCode and exec host functions (ADR-0591)', async () => {
  // Reuses the install of the first case.
  const app = join(work, 'app');
  writeFileSync(
    join(app, 'host.js'),
    `import { createSandbox, runCode } from '@riftydev/isolate-host';
const hostFunctions = { double: async (n) => n * 2 };
const call = "require('rifty:host').double(21).then((v) => console.log(v))";
const r = await runCode(call, { hostFunctions });
const sb = await createSandbox();
await sb.writeFile('/workspace/main.js', call);
const e = await sb.exec('main.js', { hostFunctions });
await sb.destroy();
console.log(JSON.stringify([r.stdout, r.exitCode, e.stdout, e.exitCode]));
`,
  );
  const out = await childOut(process.execPath, ['host.js'], {
    cwd: app,
    env: { PATH: process.env.PATH ?? '' },
  });
  expect(JSON.parse(out)).toEqual(['42\n', 0, '42\n', 0]);
}, 240_000);
