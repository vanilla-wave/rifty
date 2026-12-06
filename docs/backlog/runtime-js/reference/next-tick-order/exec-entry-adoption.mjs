// `exec`'s pipeline row, one promise job early (PR #516 round 9): which promise callback drains the ticks.
// Run: node exec-entry-adoption.mjs <repo>   (after `pnpm --dir packages/isolate-host run build`)
// A copy of the isolate host's dist whose guest keeps its unpatched `then`; the program's first `then` call from
// a promise adoption job (a native resolve function, no caller frame) takes it, so that callback drains nothing.
// 2026-12-06, v24.16.0: as is `…,c2,done,c3,…`; that one callback unpatched `…,c2,c3,done,…` (live Node with
// `isolate-host/tests/fixtures/rifty-ticks.cjs`).
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repo = process.argv[2];
const host = join(repo, 'packages/isolate-host');
const dir = mkdtempSync(join(tmpdir(), 'exec-entry-adoption-'));
try {
  mkdirSync(join(dir, 'dist'));
  symlinkSync(join(host, 'node_modules'), join(dir, 'node_modules'));
  for (const f of ['index.js', 'child.js', 'codec.js'])
    copyFileSync(join(host, 'dist', f), join(dir, 'dist', f));
  const anchor = 'const origThen = Promise.prototype.then;';
  const guest = readFileSync(join(host, 'dist/guest.js'), 'utf8');
  if (guest.split(anchor).length !== 2) throw new Error('anchor');
  writeFileSync(
    join(dir, 'dist/guest.js'),
    guest.replace(anchor, `${anchor} globalThis.__nativeThen = origThen;`),
  );
  const { createSandbox } = await import(join(dir, 'dist/index.js'));
  const program = readFileSync(
    join(repo, 'tests/integration/node-streams-differential/programs/t1-tick-order.cjs'),
    'utf8',
  );
  const hook = `const patched = Promise.prototype.then; let once = false;
Promise.prototype.then = function (ok, err) {
  const adoption = !once && typeof ok === 'function' && String(ok).includes('[native code]') &&
    new Error().stack.trim().split('\\n').length === 2;
  if (adoption) once = true;
  return (adoption ? globalThis.__nativeThen : patched).call(this, ok, err);
};\n`;
  for (const [name, prefix] of [
    ['as is', ''],
    ['adoption unpatched', hook],
  ]) {
    const sb = await createSandbox();
    try {
      await sb.writeFile('/workspace/main.cjs', prefix + program);
      const r = await sb.exec('main.cjs', {
        args: ['--only=stream/promises.pipeline beside 12 promise jobs'],
      });
      console.log(name, r.stdout.trim());
    } finally {
      await sb.destroy();
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
