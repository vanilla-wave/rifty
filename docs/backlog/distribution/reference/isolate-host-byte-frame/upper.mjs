// The largest state one run carries through the public API. node upper.mjs <pkg> <MiB...>
import { join } from 'node:path';
const [pkg, ...sizes] = process.argv.slice(2);
const { createSandbox, poolReruns } = await import(join(pkg, 'dist/index.js'));
for (const s of sizes.map(Number)) {
  const b = poolReruns();
  const t = performance.now();
  let line;
  try {
    const sb = await createSandbox({ maxFsBytes: s * 3 * 2 ** 20, maxFileBytes: s * 2 ** 20 });
    await sb.writeFile('a.js', "console.log(require('fs').statSync('big').size)");
    await sb.writeFile('big', new Uint8Array(s * 2 ** 20));
    const r = await sb.exec('a.js', { memoryLimitMb: s * 4 + 256, timeoutMs: 240000 });
    line = `exit ${r.exitCode} out ${r.stdout.trim()} refused ${r.stateRefused} term ${r.termination}`;
    await sb.destroy();
  } catch (e) {
    line = `rejected ${e.code} ${String(e.message).slice(0, 110)}`;
  }
  console.log(
    `${s} MiB: ${line}; reruns ${poolReruns() - b}; ${((performance.now() - t) / 1000).toFixed(1)} s`,
  );
}
process.exit(0);
