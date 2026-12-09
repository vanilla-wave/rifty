/**
 * A child compromised by an isolate escape is hostile (ADR-0557 §6): the
 * consumer parses its fd-3 frames itself and judges each one. Each case runs
 * the real built `runCode` from a copy of the package whose `dist/child.js` is
 * a real hostile Node process writing raw bytes to fd 3; the consumer must
 * kill it and reject with a distinct protocol error — never throw, never hang,
 * never hold more than the output cap (I4).
 */
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CHANNEL_END_GRACE_MS } from '../src/pool.ts';
import {
  FrameReader,
  HEADER,
  KIND,
  RequestReader,
  STUCK_GRACE_MS,
  type WorkerRequest,
  frame,
} from '../src/protocol.ts';
import { childOut, consumer } from './support.ts';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'isolate-host-hostile-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/**
 * Hostile child bodies: `f(kind, payload)` writes a frame with a true length
 * header, `raw(bytes)` writes anything. Each runs after reading the request (cap 1024).
 */
const HOSTILE: Readonly<Record<string, string>> = {
  'garbage bytes': 'raw([0xff, 0x0f, 0x99, 0x99, 0x99, 0x42, 0x42, 0x42, 0x42])',
  'unknown kind': 'f(10, [])',
  // A host call (ADR-0591) for a run given no functions.
  'call frame for a run given no functions': 'f(9, [0, 0, 0, 1, 0, 0, 0, 0, 0])',
  'kind zero': 'f(0, [1])',
  'frame announcing 4 GiB': 'raw([0xff, 0xff, 0xff, 0xf0, 1, ...C])',
  'output announcing past the cap': 'raw([0, 0, 0x10, 0, 1, ...C])',
  'output fd 3': 'f(1, [3, 0, 65])',
  'output truncated flag 2': 'f(1, [1, 2, 65])',
  'output header too short': 'f(1, [1])',
  'output with no new bytes': 'f(1, [1, 0])',
  'output past the cap in two frames':
    'f(1, [1, 0, ...new Array(1000).fill(65)]); f(1, [2, 0, ...new Array(100).fill(66)])',
  'output truncation reverted': 'f(1, [1, 1, 65]); f(1, [1, 0, 66])',
  'exit payload empty': 'f(2, [])',
  'exit payload too long': 'f(2, [0, 0])',
  'memory payload not empty': 'f(3, [0])',
  'error text over 4 KiB': 'f(4, new Array(5000).fill(120))',
  // `gone` frees a slot and lets destroy() go on: only after the call's terminal frame.
  'gone before the terminal frame': 'f(8, [])',
  'gone for a call not on this worker': 'C = [0, 0, 0x7f, 0x7f]; f(8, [])',
  // A header split across writes must not be mistaken for a short frame.
  'byte-by-byte garbage': 'for (const b of [0xff, 0xff, 0xff, 0xff, 1, ...C]) raw([b])',
};

function hostilePackage(label: string, body: string): string {
  const dir = join(work, label.replace(/\W+/g, '-'));
  cpSync(join(PACKAGE_DIR, 'dist'), join(dir, 'dist'), { recursive: true });
  cpSync(join(PACKAGE_DIR, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(PACKAGE_DIR, 'node_modules'), join(dir, 'node_modules'));
  writeFileSync(
    join(dir, 'dist', 'child.js'),
    `import { closeSync, writeFileSync, writeSync } from 'node:fs';
     const raw = (bytes) => writeSync(3, Uint8Array.from(bytes));
     let C = [];
     const f = (kind, payload) => {
       const b = Uint8Array.from(payload);
       const h = new Uint8Array(5); new DataView(h.buffer).setUint32(0, b.length); h[4] = kind;
       raw([...h, ...C, ...b]);
     };
     process.stdin.on('end', () => process.exit(0));
     process.stdin.once('data', (d) => {
       // The call id of the run request, big-endian: what every frame addresses (read from the
       // line's head: a sandbox run's line may come in pieces).
       const call = Number(/"call":(\\d+)/.exec(String(d))[1]);
       C = [call >>> 24, (call >>> 16) & 255, (call >>> 8) & 255, call & 255];
       ${body}; setInterval(() => {}, 1000);
     });`,
  );
  return join(dir, 'dist', 'index.js');
}

/** Run `runCode('1', options)` in a separate consumer process; a throw there is reported, not fatal. */
async function consume(
  entry: string,
  options: string,
  flags: string[] = [],
  before = '',
): Promise<unknown> {
  const script = `const { runCode } = await import(${JSON.stringify(new URL(`file://${entry}`).href)});
    const t = Date.now();
    process.on('uncaughtException', (e) => { console.log(JSON.stringify({ uncaught: e.message })); process.exit(0); });
    ${before}
    runCode('1', ${options}).then(
      async (r) => console.log(JSON.stringify({ resolved: r, ms: Date.now() - t, held: await globalThis.held })),
      async (e) => console.log(JSON.stringify({ rejected: e.message, ms: Date.now() - t, held: await globalThis.held })),
    );`;
  const stdout = await childOut(process.execPath, [...flags, '--input-type=module', '-e', script]);
  // The last line: an uncaught throw after the call settled is printed after its result.
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
}

/**
 * A preempted consumer, at the instant that matters: arming the closed-channel
 * grace, it stops running until its child (cued by SIGUSR2) has exited and the
 * grace is due, so the exit is still unread when the grace timer fires. `ps`
 * shows the exit; no fixed wait.
 */
const STARVED_AT_GRACE = `const { execFileSync } = await import('node:child_process');
  const kids = () => execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8' })
    .split('\\n').map((l) => /^\\s*(\\d+)\\s+(\\d+)\\s+(\\S+)\\s+(.*)$/.exec(l))
    .filter((m) => m && Number(m[2]) === process.pid);
  const arm = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const timer = arm(fn, ms, ...args);
    if (ms === ${CHANNEL_END_GRACE_MS}) {
      const due = performance.now() + ms;
      for (const m of kids()) if (m[4].includes('child.js')) process.kill(Number(m[1]), 'SIGUSR2');
      const end = Date.now() + 10000;
      while (!kids().some((m) => m[3].startsWith('Z'))) if (Date.now() > end) throw new Error('no exit');
      while (performance.now() < due + 5);
    }
    return timer;
  };`;

describe('consumer treats the child channel as hostile', () => {
  for (const [label, body] of Object.entries(HOSTILE)) {
    it(label, async () => {
      const report = (await consume(
        hostilePackage(label, body),
        '{ timeoutMs: 5000, maxOutputBytes: 1024 }',
      )) as { rejected?: string; ms?: number };
      expect(report.rejected).toMatch(/^isolate-host child protocol violation: /);
      expect(report.ms).toBeLessThan(1000);
    });
  }

  it('a second gone for one call ends the worker as hostile', async () => {
    const entry = hostilePackage('gone twice', 'f(2, [0]); f(8, []); f(8, [])');
    const { value } = await consumer(
      `const r = await settle(runCode('1', { timeoutMs: 5000 }));
       await sleep(300);
       out({ exitCode: r.exitCode, workers: children().length });`,
      { entry: pathToFileURL(entry).href },
    );
    expect(value).toEqual({ exitCode: 0, workers: 0 });
  });

  it('a terminal frame never followed by gone: the worker is retired after the stuck grace', async () => {
    // A broken or hostile worker cannot hold destroy() or a slot forever (ADR-0563 §4 grace).
    const entry = hostilePackage('terminal then silence', 'f(7, [1]); f(2, [0])');
    const { value } = await consumer(
      `const sb = await createSandbox();
       await sb.writeFile('a.js', '1');
       const t = now();
       const r = await settle(sb.exec('a.js'));
       await sb.destroy();
       out({ stateRefused: r.stateRefused, ms: now() - t, workers: children().length });`,
      { entry: pathToFileURL(entry).href },
    );
    const v = value as { stateRefused: string; ms: number; workers: number };
    expect(v.stateRefused).toBe('ERR_ISOLATE_HOST_SANDBOX_CAPTURE');
    expect(v.ms).toBeGreaterThanOrEqual(STUCK_GRACE_MS);
    expect(v.ms).toBeLessThan(STUCK_GRACE_MS + 3000);
    expect(v.workers).toBe(0);
  });

  it('a legal header with a never-completed payload buffers at most one legal frame', async () => {
    // Announces a 1026-byte output frame (cap 1024), sends 1000 bytes of it, then stalls.
    const entry = hostilePackage(
      'stalled frame',
      'raw([0, 0, 0x04, 0x02, 1, ...C, 1, 0, ...new Array(998).fill(65)])',
    );
    const report = (await consume(entry, '{ timeoutMs: 2000, maxOutputBytes: 1024 }')) as {
      resolved?: { termination?: string; stdout: string };
    };
    expect(report.resolved?.termination).toBe('timeout');
    expect(report.resolved?.stdout).toBe('');
  });

  it('accepted output is copied, never kept as views into received buffers', async () => {
    // 2^16 valid one-byte frames, then the child idles. While the call is pending the
    // consumer holds the bytes (64 KiB) in one buffer, not 2^16 received chunk objects.
    // Judged by the live holders of bytes the call added (Uint8Array incl. Buffer, DataView,
    // ArrayBuffer), counted after a precise GC: a heap-size delta also moves with V8's own
    // code and lazily freed backing stores (a negative delta red on CI). Not caught: a string
    // per frame (green on the heap-delta oracle too).
    const entry = hostilePackage(
      'valid one-byte flood',
      'for (let i = 0; i < 1 << 16; i++) f(1, [1, 0, 65])',
    );
    const report = (await consume(
      entry,
      '{ timeoutMs: 6000, maxOutputBytes: 1 << 20 }',
      ['--disable-warning=ExperimentalWarning'],
      `const { queryObjects } = await import('node:v8');
       const views = () => [Uint8Array, DataView, ArrayBuffer].reduce((n, c) => n + queryObjects(c, { format: 'count' }), 0);
       const base = views();
       setTimeout(() => { globalThis.held = views() - base; }, 4500);`,
    )) as { resolved?: { stdout: string; termination?: string }; held?: number };
    expect(report.resolved?.stdout.length).toBe(1 << 16);
    expect(report.resolved?.termination).toBe('timeout');
    // The call's own buffers (stdout, stderr, frame reader): a handful; one holder per frame is 2^16.
    expect(report.held).toBeLessThan(64);
  }, 30_000);

  it('a frame fed one byte at a time is accepted whole', async () => {
    const entry = hostilePackage(
      'byte-by-byte valid',
      'for (const b of [0, 0, 0, 5, 1, ...C, 1, 0, 104, 105, 33]) raw([b]); for (const b of [0, 0, 0, 1, 2, ...C, 7]) raw([b])',
    );
    const report = (await consume(entry, '{ timeoutMs: 5000, maxOutputBytes: 1024 }')) as {
      resolved?: { stdout: string; exitCode: number | null };
    };
    expect(report.resolved).toEqual({ stdout: 'hi!', stderr: '', exitCode: 7 });
  });

  it('bytes after a terminal frame are ignored, in its chunk or after it', async () => {
    for (const [label, body] of [
      ['same chunk', 'f(2, [3]); raw([0xff, 0xff, 0xff, 0xff, 9])'],
      ['later chunk', 'f(2, [3]); setTimeout(() => raw([0xff, 0xff, 0xff, 0xff, 9]), 20)'],
    ] as const) {
      const report = (await consume(
        hostilePackage(`trailing garbage ${label}`, body),
        '{ timeoutMs: 5000, maxOutputBytes: 1024 }',
      )) as { resolved?: { exitCode: number | null } };
      expect(report.resolved?.exitCode, label).toBe(3);
    }
  });

  it('a child that closes the channel and exits is reported by its own exit code', async () => {
    // Both the closed channel and the exit describe this run; the exit is the
    // precise one, so it must win over the channel-closed outcome — also when
    // the consumer reads it only after the grace timer is due.
    const entry = hostilePackage(
      'closed then exit',
      "process.on('SIGUSR2', () => process.exit(7)); closeSync(3)",
    );
    const report = (await consume(
      entry,
      // No reachable deadline: two attempts with their stalls are not a budget question.
      '{ timeoutMs: 2 ** 31 - 1, maxOutputBytes: 1024 }',
      [],
      STARVED_AT_GRACE,
    )) as { rejected?: string };
    expect(report.rejected).toBe('isolate-host child exited unexpectedly (code 7, signal null)');
  });

  // A starved consumer judges its deadline by what it reads first, not by when the
  // child sent it: reading late cannot tell a frame sent in time from one sent after
  // (backlog distribution/isolate-host-starved-deadline-outcome). Pinned both ways.
  it('a starved consumer: a result sent after the deadline loses to it (timeout)', async () => {
    const sent = join(work, 'late-frame-sent');
    const entry = hostilePackage(
      'result after a starved deadline',
      // Its timer starts after the call did: the frame leaves after the 1500 ms deadline.
      `setTimeout(() => { f(2, [5]); writeFileSync(${JSON.stringify(sent)}, '') }, 1600)`,
    );
    const report = (await consume(
      entry,
      '{ timeoutMs: 1500, maxOutputBytes: 1024 }',
      [],
      `const { existsSync } = await import('node:fs');
       queueMicrotask(() => {
         const end = Date.now() + 10000;
         while (!existsSync(${JSON.stringify(sent)})) if (Date.now() > end) throw new Error('no frame');
       });`,
    )) as { resolved?: unknown };
    expect(report.resolved).toEqual({
      stdout: '',
      stderr: '',
      exitCode: null,
      termination: 'timeout',
    });
  });

  it('a starved consumer: a rerun that finishes after the deadline is a lost call (F1)', async () => {
    // Order imposed, no start in the budget: the call lands on a warm worker the consumer
    // kills at once; its solo rerun may boot as slowly as it likes while the consumer
    // stalls (from the check phase: the next turn runs the due deadline before its poll),
    // and answers only on the consumer's cue, after the deadline. The 3000 ms bound only
    // has to cover the consumer's own turn that reads the kill and spawns the solo.
    const ready = join(work, 'starved-rerun-ready');
    const sent = join(work, 'starved-rerun-sent');
    const entry = hostilePackage(
      'rerun after a starved deadline',
      `const answer = (r) => {
         C = [r.call >>> 24, (r.call >>> 16) & 255, (r.call >>> 8) & 255, r.call & 255];
         if (r.solo) {
           process.on('SIGUSR2', () => { f(2, [5]); writeFileSync(${JSON.stringify(sent)}, '') });
           writeFileSync(${JSON.stringify(ready)}, '');
         } else if (r.code === 'prime') f(2, [0]);
       };
       answer(JSON.parse(String(d).split('\\n')[0]));
       process.stdin.on('data', (more) => answer(JSON.parse(String(more).split('\\n')[0])))`,
    );
    const report = await consume(
      entry,
      '{ timeoutMs: 3000, maxOutputBytes: 1024 }',
      [],
      `const { execFileSync } = await import('node:child_process');
       const { existsSync } = await import('node:fs');
       const kids = (zombie) => execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8' })
         .split('\\n').map((l) => /^\\s*(\\d+)\\s+(\\d+)\\s+(\\S+)\\s+(.*)$/.exec(l))
         .filter((m) => m && Number(m[2]) === process.pid && (zombie ? m[3].startsWith('Z') : m[4].includes('child.js') && !m[3].startsWith('Z')))
         .map((m) => Number(m[1]));
       const end = Date.now() + 20000;
       const until = (ok, what) => { while (!ok()) if (Date.now() > end) throw new Error('no ' + what); };
       await runCode('prime', { timeoutMs: 60000 });
       const [warm] = kids(false);
       queueMicrotask(() => {
         const due = performance.now() + 3000;
         process.kill(warm, 'SIGKILL');
         until(() => kids(true).includes(warm), 'exit');
         const step = () => {
           const solo = kids(false).find((p) => p !== warm);
           if (solo === undefined) {
             // Read late (the deadline won): a readable red, not a spin until the harness kills it.
             if (Date.now() > end) throw new Error('no solo rerun spawned');
             return void setImmediate(step);
           }
           until(() => existsSync(${JSON.stringify(ready)}), 'ready');
           until(() => performance.now() >= due + 5, 'deadline');
           process.kill(solo, 'SIGUSR2');
           until(() => existsSync(${JSON.stringify(sent)}), 'frame');
         };
         setImmediate(step);
       });`,
    );
    expect(report).toEqual({
      rejected:
        'isolate-host child exited unexpectedly (code null, signal SIGKILL); its rerun did not finish within timeoutMs',
      ms: expect.any(Number),
    });
  });

  // From its channel's end the worker can answer nothing: it takes no call and is never
  // idle, through the grace and until its loss is decided. Each case acts inside the
  // consumer's 'end' handler (where the grace is armed), so no timing decides it.
  const AT_CHANNEL_END = (act: string) => `const arm = globalThis.setTimeout;
    let acted = false;
    globalThis.setTimeout = (fn, ms, ...args) => {
      const timer = arm(fn, ms, ...args);
      if (ms === ${CHANNEL_END_GRACE_MS} && !acted) { acted = true; ${act} }
      return timer;
    };`;
  const ANSWER = (
    cases: string,
  ) => `const id = (c) => [c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];
    const answer = (r) => { C = id(r.call); ${cases} };
    const each = (chunk) => { for (const l of String(chunk).trim().split('\\n')) answer(JSON.parse(l)) };
    each(d);
    process.stdin.on('data', each)`;

  it('a worker whose result channel ended takes no new call: the call gets a fresh worker, not a spent rerun', async () => {
    const entry = hostilePackage(
      'placement after channel end',
      // A solo answers 4, a fresh worker 9: which one served `second` is in its result.
      ANSWER(`if (r.solo) f(2, [4]);
        else if (r.code === 'first') closeSync(3);
        else f(2, [9]);`),
    );
    const { value } = await consumer(
      `let second;
       ${AT_CHANNEL_END("second = settle(runCode('second'));")}
       const first = await settle(runCode('first'));
       out({ first, second: await second });`,
      { entry: pathToFileURL(entry).href },
    );
    expect(value).toEqual({
      first: { stdout: '', stderr: '', exitCode: 4 },
      second: { stdout: '', stderr: '', exitCode: 9 },
    });
  });

  it('a worker whose result channel ended is not idle: a healthy warm worker survives it', async () => {
    // Worker A holds 4 calls, B 1. A answers its 4 and ends its channel; at that end B
    // answers. B going idle must not count A as a second idle worker and end itself.
    const marker = (name: string) => JSON.stringify(join(work, `idle-${name}`));
    const entry = hostilePackage(
      'idle after channel end',
      `const calls = [];
       process.on('SIGUSR1', () => { for (const c of calls) { C = id(c); f(2, [0]); } closeSync(3); });
       ${ANSWER(`if (r.code === 'bad') { calls.push(r.call); if (calls.length === 4) writeFileSync(${marker('bad')}, String(process.pid)); }
         else if (r.code === 'healthy') {
           process.on('SIGUSR2', () => { C = id(r.call); f(2, [0]); });
           writeFileSync(${marker('healthy')}, String(process.pid));
         } else { writeFileSync(${marker('next')}, String(process.pid)); f(2, [0]); }`)}`,
    );
    const { value } = await consumer(
      `const { existsSync } = await import('node:fs');
       const pid = (m) => Number(readFileSync(m, 'utf8'));
       const calls = [...Array.from({ length: 4 }, () => settle(runCode('bad'))), settle(runCode('healthy'))];
       await waitFor(() => (existsSync(${marker('bad')}) && existsSync(${marker('healthy')}) ? true : undefined), 20000);
       const healthy = pid(${marker('healthy')});
       // At A's channel end B answers, and A's grace runs only once B's call settled:
       // B goes idle inside A's window, whatever the timing.
       const arm = globalThis.setTimeout;
       let held = false;
       globalThis.setTimeout = (fn, ms, ...args) => {
         if (ms !== ${CHANNEL_END_GRACE_MS} || held) return arm(fn, ms, ...args);
         held = true;
         process.kill(healthy, 'SIGUSR2');
         return arm(() => void calls[4].then(() => fn(...args)), ms);
       };
       process.kill(pid(${marker('bad')}), 'SIGUSR1');
       const results = await Promise.all(calls);
       const next = await settle(runCode('next'));
       out({ results, next, servedBy: pid(${marker('next')}) === healthy ? 'healthy' : 'another' });`,
      { entry: pathToFileURL(entry).href },
    );
    const ok = { stdout: '', stderr: '', exitCode: 0 };
    expect(value).toEqual({ results: [ok, ok, ok, ok, ok], next: ok, servedBy: 'healthy' });
  });

  it('a starved consumer: a result sent before the deadline but read after it is timeout (declared, compat ⚠️)', async () => {
    // From the call on the consumer does not run until the child has written its exit
    // frame and the deadline is due; the frame waits unread. Node has no such deadline:
    // the honest outcome is the result; today it is `timeout`.
    const marker = join(work, 'exit-frame-written');
    const entry = hostilePackage(
      'result before a starved deadline',
      `f(2, [5]); writeFileSync(${JSON.stringify(marker)}, '')`,
    );
    const report = (await consume(
      entry,
      '{ timeoutMs: 1500, maxOutputBytes: 1024 }',
      [],
      `const { existsSync } = await import('node:fs');
       queueMicrotask(() => {
         const due = performance.now() + 1500;
         const end = Date.now() + 10000;
         while (!existsSync(${JSON.stringify(marker)})) if (Date.now() > end) throw new Error('no frame');
         while (performance.now() < due + 5);
       });`,
    )) as { resolved?: unknown };
    expect(report.resolved).toEqual({
      stdout: '',
      stderr: '',
      exitCode: null,
      termination: 'timeout',
    });
  });

  it('a starved consumer: a worker lost before the deadline but read after it is timeout, no rerun (declared, compat ⚠️)', async () => {
    // The child dies at once (channel and exit together); the consumer does not run
    // until it is a zombie and the deadline is due. The honest outcome is a lost worker
    // and its rerun; today the deadline is read first.
    const entry = hostilePackage(
      'lost before a starved deadline',
      "process.kill(process.pid, 'SIGKILL')",
    );
    const report = (await consume(
      entry,
      '{ timeoutMs: 1500, maxOutputBytes: 1024 }',
      [],
      `const { execFileSync } = await import('node:child_process');
       const zombie = () => execFileSync('ps', ['-A', '-o', 'ppid=,stat='], { encoding: 'utf8' })
         .split('\\n').some((l) => { const [ppid, stat] = l.trim().split(/\\s+/); return Number(ppid) === process.pid && stat?.startsWith('Z'); });
       queueMicrotask(() => {
         const due = performance.now() + 1500;
         const end = Date.now() + 10000;
         while (!zombie()) if (Date.now() > end) throw new Error('no exit');
         while (performance.now() < due + 5);
       });`,
    )) as { resolved?: unknown };
    expect(report.resolved).toEqual({
      stdout: '',
      stderr: '',
      exitCode: null,
      termination: 'timeout',
    });
  });

  it('a channel closed without a result is its own outcome, not the deadline', async () => {
    // The child closes fd 3 and lives on; the call must not wait for timeoutMs.
    const entry = hostilePackage('channel closed', 'closeSync(3)');
    const started = Date.now();
    const report = (await consume(entry, '{ timeoutMs: 20000, maxOutputBytes: 1024 }')) as {
      rejected?: string;
      ms?: number;
    };
    // A lost worker (ADR-0563 §6): named by its exit, which the consumer forced.
    expect(report.rejected).toBe(
      'isolate-host child exited unexpectedly (code null, signal SIGKILL) after closing its result channel without a result',
    );
    // physical: observed 474 ms (whole row; max of 11 CI jobs), margin 10.5× (EPYC 7763, 2026-12-06/07)
    expect(Date.now() - started).toBeLessThan(5000);
    expect(report.ms).toBeLessThan(1000);
  });
});

/**
 * Host calls (ADR-0591) from a hostile worker, for a run given `f`: `call(id, index, value)` writes a
 * `call` frame, `U` is `undefined`'s encoding. Each must end the worker as hostile and start nothing
 * it did not ask for; `calls` are the values `f` was started with.
 */
const HOSTILE_CALLS: Readonly<Record<string, { body: string; calls: unknown[] }>> = {
  'an index past the names': { body: 'hostCall(1, 1, U)', calls: [] },
  'a first id that is not 1': { body: 'hostCall(2, 0, U)', calls: [] },
  'an id repeated': { body: 'hostCall(1, 0, U); hostCall(1, 0, U)', calls: [undefined] },
  'a payload shorter than its ids and a value': {
    body: 'f(9, [0, 0, 0, 1, 0, 0, 0, 0])',
    calls: [],
  },
  'a value of an unknown tag': { body: 'hostCall(1, 0, [0xff])', calls: [] },
  'a value with trailing bytes': { body: 'hostCall(1, 0, [0, 0])', calls: [] },
  'a string longer than the frame': { body: 'hostCall(1, 0, [5, 9, 0, 0, 0, 65])', calls: [] },
  'an object with a duplicate key': {
    body: 'hostCall(1, 0, [9, 2, 0, 0, 0, 5, 1, 0, 0, 0, 97, 0, 5, 1, 0, 0, 0, 97, 0])',
    calls: [],
  },
  'nesting past 64': {
    body: 'hostCall(1, 0, [...new Array(65).fill([8, 1, 0, 0, 0]).flat(), 0])',
    calls: [],
  },
  'a 65th call in flight': {
    body: 'for (let i = 1; i <= 65; i++) hostCall(i, 0, U)',
    calls: new Array(64).fill(undefined),
  },
  'a call announcing past 32 MiB': {
    body: 'raw([...u32(8 + 32 * 2 ** 20 + 1), 9, ...C])',
    calls: [],
  },
  'a call for another run': {
    body: 'C = [0, 0, 0x7f, 0x7f]; hostCall(1, 0, U)',
    calls: [],
  },
  // 16 MiB encoded, then 16 MiB + 1 while the first is in flight.
  'calls past 32 MiB encoded in flight together': {
    body: 'bytesCall(1, 16 * 2 ** 20 - 5); bytesCall(2, 16 * 2 ** 20 - 4)',
    calls: [16 * 2 ** 20 - 5],
  },
};

describe('a hostile worker reaches no host function wrongly (ADR-0591)', () => {
  const calls = `globalThis.calls = [];
    Object.defineProperty(globalThis, 'held', { get: () => new Promise((r) => setTimeout(() => r(globalThis.calls), 100)) });`;
  const options =
    '{ timeoutMs: 5000, maxOutputBytes: 1024, hostFunctions: { f: (v) => { globalThis.calls.push(v instanceof Uint8Array ? v.byteLength : v); return new Promise(() => {}); } } }';
  const helpers = `const u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const U = [0];
    const hostCall = (id, index, value) => f(9, [...u32(id), ...u32(index), ...value]);
    const all = (b) => { for (let o = 0; o < b.length; ) { try { o += writeSync(3, b, o); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } };
    const bytesCall = (id, n) => {
      const p = new Uint8Array(13 + n), v = new DataView(p.buffer);
      v.setUint32(0, id); p[8] = 7; v.setUint32(9, n, true);
      const h = new Uint8Array(9); new DataView(h.buffer).setUint32(0, p.length); h[4] = 9; h.set(C, 5);
      all(h); all(p);
    };`;
  for (const [label, { body, calls: started }] of Object.entries(HOSTILE_CALLS)) {
    it(label, async () => {
      const report = (await consume(
        hostilePackage(`call ${label}`, `${helpers} ${body}`),
        options,
        [],
        calls,
      )) as { rejected?: string; ms?: number; held?: unknown[] };
      expect(report.rejected).toMatch(/^isolate-host child protocol violation: /);
      // Once a function started, the rejection says so (ADR-0591 §10).
      if (started.length > 0) expect(report.rejected).toMatch(/; a host function was called/);
      else expect(report.rejected).not.toMatch(/host function was called/);
      expect(report.ms).toBeLessThan(1000);
      // Undefined values print as null in the report's JSON.
      expect(report.held).toEqual(started.map((v) => v ?? null));
    });
  }

  it('an error frame after a call started: the rejection says a function was called', async () => {
    const report = (await consume(
      hostilePackage('error after a call', `${helpers} hostCall(1, 0, U); f(4, [120])`),
      options,
      [],
      calls,
    )) as { rejected?: string; held?: unknown[] };
    expect(report.rejected).toMatch(/^isolate-host child failed: x; a host function was called/);
    expect(report.held).toEqual([null]);
  });

  it('a call frame after the run ended starts nothing; the result stands', async () => {
    const report = (await consume(
      hostilePackage('call after the end', `${helpers} f(2, [0]); f(8, []); hostCall(1, 0, U)`),
      options,
      [],
      calls,
    )) as { resolved?: { exitCode: number }; held?: unknown[] };
    expect(report.resolved?.exitCode).toBe(0);
    expect(report.held).toEqual([]);
  });

  it('a call frame of a run the consumer already settled is judged and dropped: nothing starts', async () => {
    const report = (await consume(
      hostilePackage(
        'call after the deadline',
        // Sent as the cancel arrives: the consumer settled the run before reading it.
        `${helpers} process.stdin.on('data', (d) => { if (String(d).includes('"cancel"')) { hostCall(1, 0, U); f(2, [1]); f(8, []); } })`,
      ),
      options.replace('timeoutMs: 5000', 'timeoutMs: 300'),
      [],
      calls,
    )) as { resolved?: { termination: string }; held?: unknown[] };
    expect(report.resolved?.termination).toBe('timeout');
    expect(report.held).toEqual([]);
  });
});

describe('FrameReader framing is independent of how the bytes are chunked', () => {
  // Deterministic, unlike a pipe: every split point and one byte at a time.
  const max = (kind: number, call: number): number | string =>
    call !== 7
      ? `call ${call}`
      : kind === KIND.output
        ? 16
        : kind === KIND.exit
          ? 1
          : `kind ${kind}`;
  const stream = Uint8Array.from([
    ...frame(KIND.output, 7, Uint8Array.of(1, 0, 0x61, 0x62)),
    ...frame(KIND.output, 7, Uint8Array.of(2, 0, 0x63)),
    ...frame(KIND.exit, 7, Uint8Array.of(3)),
  ]);
  const feed = (chunks: Uint8Array[]) => {
    const reader = new FrameReader(max);
    const frames: [number, number, number[]][] = [];
    const violations: string[] = [];
    for (const chunk of chunks) {
      const bad = reader.push(chunk, (kind, call, payload) => {
        frames.push([kind, call, [...payload]]);
        return undefined;
      });
      if (bad !== null) violations.push(bad);
    }
    return { frames, violations };
  };
  const whole = feed([stream]);

  it('parses the stream whole', () => {
    expect(whole).toEqual({
      frames: [
        [KIND.output, 7, [1, 0, 0x61, 0x62]],
        [KIND.output, 7, [2, 0, 0x63]],
        [KIND.exit, 7, [3]],
      ],
      violations: [],
    });
  });

  it('gives the same frames at every split point', () => {
    for (let at = 1; at < stream.byteLength; at++) {
      expect({ at, ...feed([stream.slice(0, at), stream.slice(at)]) }).toEqual({ at, ...whole });
    }
  });

  it('gives the same frames one byte at a time', () => {
    expect(feed([...stream].map((b) => Uint8Array.of(b)))).toEqual(whole);
  });

  it('refuses an over-long header however it is split, before its payload arrives', () => {
    const hostile = frame(KIND.exit, 7, Uint8Array.of(0, 0));
    for (let at = 1; at < HEADER; at++) {
      expect({ at, ...feed([hostile.slice(0, at), hostile.slice(at, HEADER)]) }).toEqual({
        at,
        frames: [],
        violations: ['frame length 2 > 1'],
      });
    }
  });

  it('refuses a frame for a call the judge does not know, before its payload arrives', () => {
    const hostile = frame(KIND.exit, 8, Uint8Array.of(0));
    expect(feed([hostile.slice(0, HEADER)])).toEqual({ frames: [], violations: ['call 8'] });
  });
});

describe("the worker's stdin: a JSON line per request, its state's raw bytes before it", () => {
  const read = (chunks: readonly Uint8Array[]) => {
    const got: { request: WorkerRequest; bytes?: Uint8Array }[] = [];
    const pending: number[] = [];
    const reader = new RequestReader((request, bytes) =>
      got.push(bytes === undefined ? { request } : { request, bytes }),
    );
    for (const c of chunks) {
      reader.push(Buffer.from(c));
      pending.push(reader.pendingBytes);
    }
    return { got, pending };
  };
  const line = (request: object): Uint8Array =>
    new TextEncoder().encode(`${JSON.stringify(request)}\n`);
  const code = (call: number) => ({
    type: 'run',
    call,
    code: '',
    memoryLimitMb: 16,
    maxOutputBytes: 1,
  });
  const sandboxed = (call: number) => ({
    ...code(call),
    sandbox: { path: '/a', args: [], maxFsBytes: 9 },
  });
  const bytesLine = (bytes: unknown) => line({ type: 'bytes', bytes });
  const state = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 251);
  const small = state.subarray(0, 5);
  /** A `runCode`, a run over a state, its cancel, a run over bytes that look like newlines. */
  const wireOf = (big: Uint8Array) =>
    Buffer.concat([
      line(code(1)),
      bytesLine(big.byteLength),
      big,
      line(sandboxed(2)),
      line({ type: 'cancel', call: 1 }),
      bytesLine(3),
      Uint8Array.of(10, 10, 10),
      line(sandboxed(3)),
    ]);
  const wholeOf = (big: Uint8Array) => [
    { request: code(1) },
    { request: sandboxed(2), bytes: big },
    { request: { type: 'cancel', call: 1 } },
    { request: sandboxed(3), bytes: Uint8Array.of(10, 10, 10) },
  ];

  it('reads the same requests at every one-cut split and one byte at a time', () => {
    const wire = wireOf(small);
    for (let at = 0; at <= wire.byteLength; at++)
      expect(read([wire.subarray(0, at), wire.subarray(at)]).got, `split at ${at}`).toEqual(
        wholeOf(small),
      );
    expect(read([...wire].map((b) => Uint8Array.of(b))).got).toEqual(wholeOf(small));
    expect(read([wireOf(state)]).got).toEqual(wholeOf(state));
  });

  it("hands a request's bytes over as a buffer of exactly them, never a view of a larger one", () => {
    // isolated-vm copies a view's whole backing store into the isolate (ADR-0568 step 0 S2).
    for (const size of [1, 100, 5000, 70_000]) {
      const bytes = state.subarray(0, size);
      const { got } = read([
        Buffer.concat([bytesLine(size), bytes, line(sandboxed(1)), line(code(2))]),
      ]);
      const out = got[0]?.bytes as Uint8Array;
      expect(out).toEqual(bytes);
      expect(out.byteOffset).toBe(0);
      expect(out.buffer.byteLength).toBe(size);
      expect(got[1]).toEqual({ request: code(2) });
    }
  });

  it('keeps nothing of the buffer it was handed: the worker reads into one buffer, reused', () => {
    // Small enough for every line to straddle reads.
    const reused = Buffer.alloc(37);
    const got: { request: WorkerRequest; bytes?: Uint8Array }[] = [];
    const reader = new RequestReader((request, bytes) =>
      got.push(bytes === undefined ? { request } : { request, bytes }),
    );
    const wire = wireOf(state);
    for (let from = 0; from < wire.byteLength; ) {
      const n = wire.copy(reused, 0, from, from + reused.byteLength);
      reader.push(reused.subarray(0, n));
      reused.fill(0xff);
      from += n;
    }
    expect(got).toEqual(wholeOf(state));
  });

  it('counts exactly what it holds of a request still arriving, the state until its line: nothing once whole', () => {
    const last = line(sandboxed(2));
    const { pending } = read([
      bytesLine(state.byteLength).subarray(0, 10),
      bytesLine(state.byteLength).subarray(10),
      state.subarray(0, 1000),
      state.subarray(1000, 50_000),
      state.subarray(50_000),
      last.subarray(0, 10),
      last.subarray(10),
    ]);
    // Parsed and handed over in one step: none of it is ever parsed and still no call's.
    expect(pending).toEqual([10, 0, 1000, 50_000, 70_000, 70_010, 0]);
  });

  for (const n of [0, -1, 1.5, true, null, '3', 2 ** 60, undefined])
    it(`refuses a malformed bytes line (${String(n)}), not read as something else`, () => {
      expect(() => read([bytesLine(n)])).toThrow(TypeError);
    });

  it('hands a template its bytes; refuses bytes before another request, a sandbox run or a template without them, and two bytes lines in a row', () => {
    const wire = [bytesLine(5), small];
    const template = { type: 'template', key: 'k' };
    expect(read([...wire, line(template)]).got).toEqual([{ request: template, bytes: small }]);
    expect(() => read([line(template)])).toThrow(TypeError);
    expect(() => read([...wire, line(code(1))])).toThrow(/bytes without a request/);
    expect(() => read([...wire, line({ type: 'cancel', call: 1 })])).toThrow(TypeError);
    expect(() => read([line(sandboxed(1))])).toThrow(TypeError);
    expect(() => read([...wire, bytesLine(5)])).toThrow(TypeError);
  });
});
