/**
 * Faults while a natural exit's status is asked (ADR-0557 dated line 2026-11-29): an
 * `unhandledRejection` listener that rejects again keeps the worker asking `status`
 * forever — Node too never ends (`timeout 3 node -e …`: killed, exit 124). A deadline,
 * an abort or a lost worker there ends the call as anywhere else in a run.
 */
import { describe, expect, it } from 'vitest';
import { consumer } from './support.ts';

const ENDLESS =
  "process.on('unhandledRejection', () => { require('fs').appendFileSync('r', '1'); Promise.reject(new Error('again')) }); process.on('exit', () => { Promise.reject(new Error('rej')) })";

describe("faults during a natural exit's status loop", () => {
  it('a deadline: termination timeout at the deadline, the next call runs', async () => {
    const { value } = await consumer(`
      const t0 = now();
      const r = await settle(runCode(${JSON.stringify(ENDLESS)}, { timeoutMs: 1500 }));
      const ms = now() - t0;
      out({ r: { exitCode: r.exitCode, termination: r.termination }, ms, next: await settle(runCode('console.log(6 * 7)')) });`);
    expect(value).not.toHaveProperty('harnessError');
    const v = value as { r: unknown; ms: number; next: unknown };
    expect(v.r).toEqual({ exitCode: null, termination: 'timeout' });
    expect(v.ms).toBeGreaterThanOrEqual(1400);
    expect(v.ms).toBeLessThan(2500);
    expect(v.next).toEqual({ stdout: '42\n', stderr: '', exitCode: 0 });
  });

  it("a sandbox's deadline: timeout, the run's writes rolled back, the sandbox usable", async () => {
    const { value } = await consumer(`
      const sb = await createSandbox();
      await sb.writeFile('e.js', ${JSON.stringify(ENDLESS)});
      const r = await sb.exec('e.js', { timeoutMs: 1500 });
      const files = (await sb.list()).map((e) => e.name);
      await sb.writeFile('ok.js', 'console.log(1)');
      out({ r: { exitCode: r.exitCode, termination: r.termination }, files, next: await sb.exec('ok.js') });
      await sb.destroy();`);
    expect(value).not.toHaveProperty('harnessError');
    expect(value).toEqual({
      r: { exitCode: null, termination: 'timeout' },
      files: ['e.js'],
      next: { stdout: '1\n', stderr: '', exitCode: 0 },
    });
  });

  it("an abort: Node's AbortError, the run's writes rolled back, the sandbox usable", async () => {
    const { value } = await consumer(`
      const sb = await createSandbox();
      await sb.writeFile('e.js', ${JSON.stringify(ENDLESS)});
      const ac = new AbortController();
      const running = settle(sb.exec('e.js', { timeoutMs: 20000, signal: ac.signal }));
      await sleep(800);
      const t0 = now();
      ac.abort();
      const r = await running;
      const ms = now() - t0;
      const files = (await sb.list()).map((e) => e.name);
      await sb.writeFile('ok.js', 'console.log(1)');
      out({ r, ms, files, next: await sb.exec('ok.js') });
      await sb.destroy();`);
    expect(value).not.toHaveProperty('harnessError');
    const v = value as { r: { code?: string }; ms: number; files: string[]; next: unknown };
    expect(v.r.code).toBe('ABORT_ERR');
    expect(v.ms).toBeLessThan(1000);
    expect(v.files).toEqual(['e.js']);
    expect(v.next).toEqual({ stdout: '1\n', stderr: '', exitCode: 0 });
  });

  it('a worker lost twice there: the call rejects ERR_ISOLATE_HOST_WORKER_LOST at once', async () => {
    const { value } = await consumer(`
      const call = settle(runCode(${JSON.stringify(ENDLESS)}, { timeoutMs: 30000 }));
      const first = await waitFor(() => children()[0], 5000);
      await sleep(800);
      kill(first);
      const second = await waitFor(() => children().find((p) => p !== first), 5000);
      await sleep(800);
      const t0 = now();
      kill(second);
      const result = await call;
      out({ result, ms: now() - t0, next: await settle(runCode('console.log(6 * 7)')) });`);
    expect(value).not.toHaveProperty('harnessError');
    const v = value as { result: { code?: string }; ms: number; next: unknown };
    expect(v.result.code).toBe('ERR_ISOLATE_HOST_WORKER_LOST');
    expect(v.ms).toBeLessThan(1000);
    expect(v.next).toEqual({ stdout: '42\n', stderr: '', exitCode: 0 });
  });
});
