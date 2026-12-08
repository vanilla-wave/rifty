import type { ParityCase } from '../../src/types.ts';

/**
 * AbortSignal / destroy() timing on `fs.createReadStream` (review 2026-07-05
 * handoff #1, orders probed against Node v24): Node still OPENS the fd for a
 * pre-aborted signal — abort error + 'close' fire first, 'open'/'ready' trail
 * once the open completes; a MISSING target never opens and its ENOENT is
 * swallowed (only the abort error surfaces). destroy() right after create also
 * completes the open: open|ready|close. Abort AFTER 'end' is a no-op.
 * Each row waits for its stream's last event (pool I/O: no sleep can bound it). The missing
 * target's swallowed ENOENT has no event: its row is read at the end, after the later rows'
 * pool round trips, and every line prints there in row order. Known limit: a host that emits
 * that ENOENT later than all of those round trips passes ('exit' would bound it, but the
 * in-process runner emits none: `toolchain-build/parity-seeded-process-emits-no-exit`).
 */
const c: ParityCase = {
  cwd: '/app',
  setup: {
    files: {
      'app/data.txt': 'hello world',
      'app/big.txt': 'x'.repeat(300000),
    },
  },
  code: `
    const fs = require('node:fs');
    const watchEvents = (s) => {
      const ev = [];
      for (const n of ['open', 'ready', 'end']) s.on(n, () => ev.push(n));
      s.on('data', () => ev.push('data'));
      s.on('error', (e) => ev.push('error:' + (e.name ?? '') + ':' + (e.code ?? '')));
      s.on('close', () => ev.push('close'));
      return ev;
    };
    const event = (s, name) => new Promise((res) => s.once(name, res));
    const lines = [];

    (async () => {
      const pre = new AbortController(); pre.abort();
      const rs1 = fs.createReadStream('data.txt', { signal: pre.signal });
      const ev1 = watchEvents(rs1);
      // Node: abort error + 'close' first, 'open'/'ready' trail once the open completes.
      await event(rs1, 'ready');
      lines.push(() => ['pre-aborted-existing:', ev1.join('|')]);

      const preMiss = new AbortController(); preMiss.abort();
      const rs2 = fs.createReadStream('missing.txt', { signal: preMiss.signal });
      const ev2 = watchEvents(rs2);
      await event(rs2, 'close');
      lines.push(() => ['pre-aborted-missing:', ev2.join('|')]);

      const mid = new AbortController();
      const rs3 = fs.createReadStream('big.txt', { signal: mid.signal, highWaterMark: 1024 });
      const ev3 = [];
      for (const n of ['open', 'ready', 'end']) rs3.on(n, () => ev3.push(n));
      let firstData = false;
      rs3.on('data', () => {
        if (!firstData) { firstData = true; ev3.push('data'); mid.abort(); }
      });
      rs3.on('error', (e) => ev3.push('error:' + (e.name ?? '') + ':' + (e.code ?? '')));
      rs3.on('close', () => ev3.push('close'));
      await event(rs3, 'close');
      lines.push(() => ['abort-after-first-data:', ev3.join('|')]);

      const late = new AbortController();
      const rs4 = fs.createReadStream('data.txt', { signal: late.signal });
      const ev4 = watchEvents(rs4);
      await event(rs4, 'close');
      late.abort();
      // A reaction to the abort would be synchronous or a tick: an immediate comes after both.
      await new Promise((res) => setImmediate(res));
      lines.push(() => ['abort-after-end:', ev4.join('|')]);

      const rs5 = fs.createReadStream('data.txt');
      const ev5 = watchEvents(rs5);
      rs5.destroy();
      await event(rs5, 'close');
      lines.push(() => ['destroy-pre-open:', ev5.join('|')]);

      for (const line of lines) console.log(...line());
    })();
  `,
};

export default c;
