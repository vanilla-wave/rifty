// calib-pipe.mjs [busyMs]: 117 MB (one template request line) parent → child stdin in 4 MiB Buffers, the child
// only counts bytes; then 88 MB child → parent on fd 3. Optional: the parent's thread busy `busyMs` every 200 ms.
import { spawn } from 'node:child_process';
const busy = Number(process.argv[2] ?? 0);
if (process.argv[2] === 'child') {
  const { Socket } = await import('node:net');
  let n = 0;
  process.stdin.on('data', (c) => {
    n += c.length;
    if (n >= 117 << 20) {
      const out = new Socket({ fd: 3, readable: false, writable: true });
      const t = process.hrtime.bigint();
      out.write(Buffer.alloc(88 << 20, 1), () => process.exit(0));
    }
  });
} else {
  const child = spawn(process.execPath, [new URL(import.meta.url).pathname, 'child'], {
    stdio: ['pipe', 'inherit', 'inherit', 'pipe'],
  });
  if (busy)
    setInterval(() => {
      const t = performance.now();
      while (performance.now() - t < busy);
    }, 200);
  await new Promise((r) => setTimeout(r, 300));
  const piece = Buffer.alloc(4 << 20, 65);
  let back = 0;
  let tIn;
  const t0 = performance.now();
  for (let s = 0; s < 117 << 20; s += piece.length)
    child.stdin.write(s + piece.length > 117 << 20 ? piece.subarray(0, (117 << 20) - s) : piece);
  child.stdio[3].on('data', (c) => {
    tIn ??= performance.now();
    back += c.length;
    if (back >= 88 << 20) {
      const t = performance.now();
      console.log(
        `busy ${busy}: 117 MiB in ${(tIn - t0).toFixed(0)} ms (≤, includes child's first write), 88 MiB back ${(t - tIn).toFixed(0)} ms`,
      );
      process.exit(0);
    }
  });
}
