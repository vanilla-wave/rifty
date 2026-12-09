import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * What npm's script runner does (ADR-0595 acceptance; parity twin
 * `child_process/script-runner-path-bin`): a bin dir prepended to `PATH`, the
 * script through `sh -c` with inherited stdio, then the bin by name via `execFile`.
 * The bin dir is the project's `bin/`: Workbench refuses `node` over a
 * `node_modules` no install published (the parity twin uses `node_modules/.bin`).
 */
const cli = `#!/usr/bin/env node
console.log('my-bin', JSON.stringify(process.argv.slice(2)), process.env.PATH.split(':')[0].endsWith('/bin'));
`;

export const SCRIPT_RUNNER_FILES: Readonly<Record<string, string>> = {
  'package.json': '{"name":"app","version":"1.0.0"}',
  'bin/my-bin': cli,
  'runner.cjs': `
const cp = require('node:child_process');
const path = require('node:path');
const bin = path.join(process.cwd(), 'bin');
const env = { ...process.env, PATH: [bin, process.env.PATH].join(':') };
const child = cp.spawn('sh', ['-c', 'node -e "console.log(process.argv.length, process.execArgv[0])" && my-bin --flag'], { env, stdio: 'inherit' });
child.on('close', (code, signal) => {
  console.log('script exit', code, signal);
  cp.execFile('my-bin', ['plain', 'two words'], { env }, (error, stdout, stderr) => {
    console.log('execFile', error, JSON.stringify(stdout), JSON.stringify(stderr));
  });
});
`,
};

/** Real Node's stdout for `node runner.cjs` over the same files (the exec bit set: rifty's VFS has none). */
export function nodeScriptRunnerOutput(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rifty-script-runner-'));
  try {
    for (const [path, body] of Object.entries(SCRIPT_RUNNER_FILES)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    chmodSync(join(dir, 'bin/my-bin'), 0o755);
    // A plain login env: the runner's own FORCE_COLOR would colour Node's console.
    const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir };
    const run = spawnSync(process.execPath, ['runner.cjs'], { cwd: dir, env, encoding: 'utf8' });
    if (run.status !== 0 || run.stderr !== '') throw new Error(`node oracle failed: ${run.stderr}`);
    return run.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
