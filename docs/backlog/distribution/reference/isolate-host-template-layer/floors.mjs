// The smallest `memoryLimitMb` a run passes at, counted: `node floors.mjs <isolate-host package> <runs>
// <runCode limits> <exec limits>` (comma lists); `console.log(1)` by `runCode`, and by a sandbox without a template.
import { join } from 'node:path';

const [pkg, runs, code, exec] = process.argv.slice(2);
const { createSandbox, runCode } = await import(join(pkg, 'dist/index.js'));
const list = (s) => s.split(',').filter(Boolean).map(Number);
const N = Number(runs);
const count = async (fn) => {
  let ok = 0;
  for (let i = 0; i < N; i++) {
    const r = await fn();
    if (r.exitCode === 0 && r.stdout === '1\n' && !r.termination && !r.stateRefused) ok++;
  }
  return `${ok}/${N}`;
};
for (const mb of list(code))
  console.log(
    `runCode ${mb}: ${await count(() => runCode('console.log(1)', { memoryLimitMb: mb }))}`,
  );
const sb = await createSandbox();
await sb.writeFile('a.js', 'console.log(1)');
for (const mb of list(exec))
  console.log(`exec ${mb}: ${await count(() => sb.exec('a.js', { memoryLimitMb: mb }))}`);
await sb.destroy();
process.exit(0);
