#!/usr/bin/env node
/**
 * Live Node's answers of the host-functions carrier's parity programs (`tests/host-functions-programs.ts`),
 * each run `-e` and as `main.js`, N times quiet and N times beside a busy loop (default 20 + 20):
 * a row goes in only if every run printed the same (AGENTS.md §Fidelity, parity rows' Node side).
 * `node scripts/host-functions-node-stability.mjs [N]`; prints one line per program and form.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const runs = Number(process.argv[2] ?? 20);
const fixtures = fileURLToPath(new URL('../tests/fixtures/host-functions/', import.meta.url));
const { ORDER, VALUES } = await import('../tests/host-functions-programs.ts');
const dir = mkdtempSync(join(tmpdir(), 'host-functions-stability-'));
const pre = join(dir, 'pre.cjs');
writeFileSync(
  pre,
  `require(${JSON.stringify(join(fixtures, 'standin.cjs'))}).install(require(${JSON.stringify(join(fixtures, 'service.cjs'))}));\n`,
);
const programs = {
  ...Object.fromEntries(Object.entries(ORDER).map(([k, v]) => [k, v.code])),
  values: VALUES,
};

function once(code, form) {
  if (form === 'file') writeFileSync(join(dir, 'main.js'), code);
  const args = form === 'eval' ? ['-r', pre, '-e', code] : ['-r', pre, 'main.js'];
  const r = spawnSync(process.execPath, args, { cwd: dir, env: {}, encoding: 'utf8' });
  return JSON.stringify([r.stdout, r.stderr, r.status]);
}

let unstable = 0;
for (const loaded of [false, true]) {
  const busy = loaded
    ? spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore' })
    : undefined;
  for (const [name, code] of Object.entries(programs)) {
    for (const form of ['eval', 'file']) {
      const seen = new Map();
      for (let i = 0; i < runs; i++) {
        const out = once(code, form);
        seen.set(out, (seen.get(out) ?? 0) + 1);
      }
      if (seen.size > 1) unstable++;
      console.log(
        `${loaded ? 'loaded' : 'quiet '} ${form} ${seen.size === 1 ? 'stable' : `UNSTABLE ${seen.size}`} ${name}`,
      );
      if (seen.size > 1) for (const [out, n] of seen) console.log(`    ${n}× ${out}`);
    }
  }
  busy?.kill('SIGKILL');
}
rmSync(dir, { recursive: true, force: true });
process.exitCode = unstable === 0 ? 0 : 1;
