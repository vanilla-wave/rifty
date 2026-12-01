// F1: reruns of a neighbour and of an exec with large args over a 30 MiB state. node f1grid.mjs <pkg> <neighbour MiB held> <M...>
import { join } from 'node:path';
const [pkg, heldS, ...Ms] = process.argv.slice(2);
const { runCode, createSandbox, poolReruns } = await import(join(pkg, 'dist/index.js'));
const held = Number(heldS);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sb = await createSandbox({ maxFsBytes: 256 << 20 });
await sb.writeFile('a.js', 'console.log(process.argv[2].length)');
await sb.writeFile('big', Buffer.alloc(30 << 20, 7));
for (const M of Ms.map(Number)) {
  const out = [];
  for (let i = 0; i < 3; i++) {
    const b = poolReruns();
    // the neighbour: `held` MiB of wasm memory touched (counted in the worker's RSS), limit 64: its ceiling is 256 + 192
    const n = runCode(
      `const m = new WebAssembly.Memory({ initial: ${Math.max(1, held * 16)}, maximum: 65536 }); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(() => console.log('n'), 2500)`,
      { memoryLimitMb: 64, timeoutMs: 60000 },
    ).then(
      (r) => r,
      (e) => ({ exitCode: e.code }),
    );
    await sleep(700);
    const e = sb
      .exec('a.js', { args: ['y'.repeat(M << 20)], memoryLimitMb: 1500, timeoutMs: 60000 })
      .then(
        (r) => r,
        (x) => ({ exitCode: x.code }),
      );
    const [x, y] = [await n, await e];
    out.push(`${poolReruns() - b}(${x.exitCode}/${y.exitCode})`);
  }
  console.log(
    `neighbour holds ${held} MiB at limit 64; args ${M} MiB: reruns(exit n/e) ${out.join(' ')}`,
  );
}
process.exit(0);
