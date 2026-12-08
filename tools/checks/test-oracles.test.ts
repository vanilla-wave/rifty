import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TASKS } from './pr-check.mjs';
import { baseApi, compare, growth, keyOf, measure, pinsOf, sinceBase } from './test-oracles.mjs';

type Finding = {
  rule: string;
  file: string;
  line: number;
  test: string;
  text: string;
  detail: string;
};
type Tree = Record<string, string>;

const ROOT = '/repo';
const scan = (tree: Tree): Finding[] =>
  measure(ROOT, Object.keys(tree), (p: string) => tree[p]).findings as Finding[];
const rules = (tree: Tree) => scan(tree).map((f) => f.rule);
/** Red against the pins of `before`: the ratchet's verdict on a PR turning `before` into `after`. */
const verdict = (before: Tree, after: Tree) => compare(scan(after), pinsOf(scan(before)));

const header = `import { expect, it } from 'vitest';\n`;
const CLEAN: Tree = {
  'pkg/a.test.ts': `${header}
it('reads back what it wrote', async () => {
  const done = new Promise<void>((resolve) => emitter.once('done', resolve));
  await done;
  expect(await read()).toBe('x');
});
`,
};
const withBody = (body: string, extra: Tree = {}, imports = ''): Tree => ({
  ...extra,
  'pkg/a.test.ts': `${header}${imports}
it('reads back what it wrote', async () => {
${body}
  expect(await read()).toBe('x');
});
`,
});

describe('a clean test is green', () => {
  it('has no finding and passes against empty pins', () => {
    expect(scan(CLEAN)).toEqual([]);
    expect(verdict(CLEAN, CLEAN)).toEqual([]);
  });
});

describe('each forbidden construct added to a clean test turns it red', () => {
  /** `race` constructs: seen and reported, never red (ADR-0585). */
  const REPORTED = new Set([
    'an any-of outcome list',
    'an imported outcome list over an awaited value',
    'an outcome list through a const alias',
    'outcomes held in a const boolean',
    'outcomes in a const Set',
    'outcomes compared with const operands',
    'outcomes split into const booleans',
    'an outcome list spread from a const',
  ]);
  const red: Record<string, [string, Tree?, string?]> = {
    'a timer promise': ['  await new Promise((r) => setTimeout(r, 300));'],
    'a timer promise resolving through a callback': [
      '  await new Promise<void>((resolve) => { setTimeout(() => resolve(), 50); });',
    ],
    'a local sleep helper': [
      '  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n  await sleep(300);',
    ],
    'an aliased helper': [
      '  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n  const pause = sleep;\n  await pause(300);',
    ],
    'a wrapped helper': [
      '  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n  const settle = () => sleep(50);\n  await settle();',
    ],
    'a helper in another file': [
      '  await settle();',
      {
        'pkg/helpers/wait.ts':
          'export const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));\n',
      },
      `import { settle } from './helpers/wait.ts';\n`,
    ],
    'a re-exported helper in another file': [
      '  await nap(100);',
      {
        'pkg/helpers/index.ts': `export { sleep as nap } from './wait.ts';\n`,
        'pkg/helpers/wait.ts':
          'export function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }\n',
      },
      `import { nap } from './helpers/index.ts';\n`,
    ],
    'node:timers/promises': ['  await delay(100);'],
    'page.waitForTimeout': ['  await page.waitForTimeout(500);'],
    'a timer racing the event': [
      `  await Promise.race([closed, new Promise((r) => setTimeout(() => r('late'), 200))]);`,
    ],
    'a timeout turned into an outcome': [
      "  const state = await Promise.race([p.then(() => 'done'), new Promise((_, reject) => setTimeout(reject, 50))]).catch(() => 'pending');\n  expect(state).toBe('pending');",
    ],
    'a timeout swallowed by try/catch': [
      "  let state = 'done';\n  try {\n    await Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error('t')), 50))]);\n  } catch {\n    state = 'pending';\n  }",
    ],
    'a busy wait on the clock': ['  const end = Date.now() + 300;\n  while (Date.now() < end) {}'],
    'a performance.now() delta': [
      '  const t0 = performance.now();\n  await run();\n  expect(performance.now() - t0).toBeLessThan(500);',
    ],
    'process.memoryUsage() through a variable': [
      '  const before = process.memoryUsage();\n  await run();\n  const grown = process.memoryUsage().heapUsed - before.heapUsed;\n  expect(grown).toBeLessThan(64 << 20);',
    ],
    'a destructured RSS': [
      '  const { rss } = process.memoryUsage();\n  expect(rss).toBeLessThan(512 * 2 ** 20);',
    ],
    'a page clock read through evaluate': [
      '  const took = await page.evaluate(() => { const t = performance.now(); work(); return performance.now() - t; });\n  expect(took).toBeLessThan(100);',
    ],
    'a duration in a hand-written assertion': [
      `  const t0 = Date.now();\n  await run();\n  if (Date.now() - t0 > 1000) throw new Error('slow');`,
    ],
    'a duration compared as a boolean': [
      '  const t0 = Date.now();\n  await run();\n  expect(Date.now() - t0 < 1000).toBe(true);',
    ],
    // `race` is report-only: a reading in an any-of list is still a reading.
    'a duration in an any-of list': [
      '  const t0 = Date.now();\n  await run();\n  expect([10, 20]).toContain(Date.now() - t0);',
    ],
    'a bucketed duration in an any-of list': [
      '  const t0 = Date.now();\n  await run();\n  const elapsedMs = Date.now() - t0;\n  expect([0, 1]).toContain(Math.floor(elapsedMs / 100));',
    ],
    'a memory reading one of a list': [
      '  await run();\n  expect(process.memoryUsage().rss).toBeOneOf([10_000_000, 20_000_000]);',
    ],
    'a duration in a const Set': [
      '  const t0 = Date.now();\n  await run();\n  const d = Date.now() - t0;\n  expect(new Set([10, 20]).has(d)).toBe(true);',
    ],
    'a retry loop': [
      '  for (let attempt = 0; attempt < 3; attempt++) {\n    try {\n      await flaky();\n      break;\n    } catch {}\n  }',
    ],
    'a retry by recursion': [
      '  const go = async (): Promise<void> => {\n    try {\n      await flaky();\n    } catch {\n      return go();\n    }\n  };\n  await go();',
    ],
    'a retry through .catch': [
      '  const go = (): Promise<void> => flaky().catch(() => go());\n  await go();',
    ],
    'a timer promise held in a variable': [
      '  const p = new Promise((r) => setTimeout(r, 300));\n  await p;',
    ],
    'a helper call held in a variable': [
      '  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n  const p = sleep(300);\n  await p;',
    ],
    'a loop that runs once on its own flag': [
      '  let once = true;\n  while (once) {\n    once = false;\n    await new Promise((r) => setTimeout(r, 300));\n  }',
    ],
    'a helper in a plainly named file': [
      '  await settle();',
      { 'pkg/settle.ts': 'export const settle = () => new Promise((r) => setTimeout(r, 300));\n' },
      `import { settle } from './settle.ts';\n`,
    ],
    'a deadline against a shifted stamp': [
      '  const start = performance.now();\n  await run();\n  expect(performance.now()).toBeLessThan(start + 100);',
    ],
    'a duration verdict held in a boolean': [
      '  const start = performance.now();\n  await run();\n  const fast = performance.now() - start < 100;\n  expect(fast).toBe(true);',
    ],
    'a retry over a literal attempt list': [
      '  for (const attempt of [1, 2, 3]) {\n    try {\n      await flaky();\n      break;\n    } catch {}\n  }',
    ],
    'a retry whose attempt reads the counter': [
      '  for (let i = 0; i < 3; i++) {\n    try {\n      await flaky(i);\n      break;\n    } catch {}\n  }',
    ],
    'a retry until a flag set on success': [
      '  let ok = false;\n  while (!ok) {\n    try {\n      await flaky();\n      ok = true;\n    } catch {}\n  }',
    ],
    'a retry through then(_, onRejected)': [
      '  const go = (): Promise<void> => flaky().then(undefined, () => go());\n  await go();',
    ],
    'a polled helper that acts': [
      `  const clickAndRead = async () => {\n    await page.click('#go');\n    return read();\n  };\n  await expect.poll(clickAndRead).toBe(1);`,
    ],
    'a waitFor callback that acts': [
      `  await vi.waitFor(async () => {\n    await page.click('#go');\n    expect(await read()).toBe(1);\n  });`,
    ],
    'a deadline held in a const': [
      '  const deadline = Date.now() + 100;\n  await work();\n  expect(Date.now()).toBeLessThan(deadline);',
    ],
    'a deadline throw outside a poll': [
      "  const deadline = Date.now() + 100;\n  await work();\n  if (Date.now() > deadline) throw new Error('slow');",
    ],
    'a helper re-exported through a plainly named module': [
      '  await settle();',
      {
        'pkg/support.ts': `export { settle } from './settle.ts';\n`,
        'pkg/settle.ts': 'export const settle = () => new Promise((r) => setTimeout(r, 100));\n',
      },
      `import { settle } from './support.ts';\n`,
    ],
    'a plainly named helper calling a sleep in a third module': [
      '  await settle();',
      {
        'pkg/settle.ts': `import { sleep } from './sleep.ts';\nexport const settle = () => sleep(100);\n`,
        'pkg/sleep.ts':
          'export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n',
      },
      `import { settle } from './settle.ts';\n`,
    ],
    'a helper whose long wait follows a short one': [
      '  await settle();',
      {
        'pkg/settle.ts':
          'export async function settle() {\n  await new Promise((r) => setTimeout(r, 0));\n  await new Promise((r) => setTimeout(r, 100));\n}\n',
      },
      `import { settle } from './settle.ts';\n`,
    ],
    'a loop driven by its own string flag': [
      "  let state = 'pending';\n  while (state === 'pending') {\n    state = 'done';\n    await new Promise((r) => setTimeout(r, 100));\n  }",
    ],
    'a loop driven by its own property flag': [
      '  const state = { once: true };\n  while (state.once) {\n    state.once = false;\n    await new Promise((r) => setTimeout(r, 100));\n  }',
    ],
    'a retry that breaks after its try': [
      '  for (let i = 0; i < 3; i++) {\n    try {\n      await flaky();\n    } catch (e) {\n      if (i === 2) throw e;\n      continue;\n    }\n    break;\n  }',
    ],
    'a retry over a const attempt list': [
      '  const attempts = [1, 2, 3];\n  for (const attempt of attempts) {\n    try {\n      await flaky();\n      break;\n    } catch {}\n  }',
    ],
    'a retry through .catch(self)': [
      '  const go = (): Promise<void> => flaky().catch(go);\n  await go();',
    ],
    'a real clock under Date-only fake timers': [
      "  vi.useFakeTimers({ toFake: ['Date'] });\n  const start = performance.now();\n  await work();\n  expect(performance.now() - start).toBeLessThan(10);",
    ],
    'performance under default fake timers (vitest fakes Date, not performance)': [
      '  vi.useFakeTimers();\n  const start = performance.now();\n  await work();\n  expect(performance.now() - start).toBeLessThan(10);',
    ],
    'a real timer under Date-only fake timers': [
      "  vi.useFakeTimers({ toFake: ['Date'] });\n  await new Promise((r) => setTimeout(r, 100));",
    ],
    'a timer after useRealTimers': [
      '  vi.useFakeTimers();\n  vi.useRealTimers();\n  await new Promise((r) => setTimeout(r, 100));',
    ],
    'an imported outcome list over an awaited value': [
      '  const out = await run();\n  expect(OUTCOMES).toContain(out);',
      { 'pkg/outcomes.ts': `export const OUTCOMES = ['a', 'b'];\n` },
      `import { OUTCOMES } from './outcomes.ts';\n`,
    ],
    'a quoted toFake that leaves timers real': [
      '  vi.useFakeTimers({ "toFake": ["Date"] });\n  await new Promise((r) => setTimeout(r, 100));',
    ],
    'a page clock: it fakes the browser, not this Node timer': [
      '  await page.clock.install();\n  await new Promise((r) => setTimeout(r, 100));',
    ],
    'real timers restored inside a nested block': [
      '  vi.useFakeTimers();\n  try {\n    vi.useRealTimers();\n    await new Promise((r) => setTimeout(r, 300));\n  } finally {\n    vi.useFakeTimers();\n  }',
    ],
    "a helper's long wait after a short parameterized one": [
      '  await settle(0);',
      {
        'pkg/settle.ts':
          'export async function settle(ms: number) {\n  await new Promise((r) => setTimeout(r, ms));\n  await new Promise((r) => setTimeout(r, 100));\n}\n',
      },
      `import { settle } from './settle.ts';\n`,
    ],
    'a loop driven by its own flag set from a const': [
      '  const NO = false;\n  let once = true;\n  while (once) {\n    await new Promise((r) => setTimeout(r, 100));\n    once = NO;\n  }',
    ],
    'stamps imported from another module': [
      '  expect(t1 - t0).toBeLessThan(100);',
      { 'pkg/clock.ts': 'export const t0 = Date.now();\nexport const t1 = Date.now();\n' },
      `import { t0, t1 } from './clock.ts';\n`,
    ],
    'an outcome list through a const alias': [
      "  const outcomes = ['done', 'pending'];\n  const accepted = outcomes;\n  expect(accepted).toContain(await outcome());",
    ],
    'outcomes held in a const boolean': [
      "  const r = await run();\n  const ok = r.code === 'ECONNRESET' || r.code === 'EPIPE';\n  expect(ok).toBe(true);",
    ],
    'outcomes in a const Set': [
      "  const r = await run();\n  const OK = new Set(['A', 'B']);\n  expect(OK.has(r.code)).toBe(true);",
    ],
    'a retry until a property flag set on success': [
      '  const state = { ok: false };\n  while (!state.ok) {\n    try {\n      await flaky();\n      state.ok = true;\n    } catch {}\n  }',
    ],
    'fake timers switched on only in a branch': [
      '  if (cond) vi.useFakeTimers();\n  await new Promise((r) => setTimeout(r, 300));',
    ],
    'useFakeTimers of something that is not vitest': [
      '  myThing.useFakeTimers();\n  await new Promise((r) => setTimeout(r, 300));',
    ],
    'fake timers that advance with the real clock': [
      '  vi.useFakeTimers({ shouldAdvanceTime: true });\n  await new Promise((r) => setTimeout(r, 300));',
    ],
    'real timers restored through a helper': [
      '  const restore = () => vi.useRealTimers();\n  vi.useFakeTimers();\n  restore();\n  await new Promise((r) => setTimeout(r, 300));',
    ],
    'a sleep inside page.evaluate under Node fake timers': [
      '  vi.useFakeTimers();\n  await page.evaluate(async () => {\n    await new Promise((r) => setTimeout(r, 100));\n  });',
    ],
    'a page clock reading under Node fake timers': [
      '  vi.useFakeTimers();\n  const elapsed = await page.evaluate(() => {\n    const t = Date.now();\n    work();\n    return Date.now() - t;\n  });\n  expect(elapsed).toBeLessThan(50);',
    ],
    'outcomes compared with const operands': [
      "  const A = 'A';\n  const B = 'B';\n  const r = await run();\n  expect(r.code === A || r.code === B).toBe(true);",
    ],
    'outcomes split into const booleans': [
      "  const r = await run();\n  const a = r.code === 'A';\n  const b = r.code === 'B';\n  expect(a || b).toBe(true);",
    ],
    'an outcome list spread from a const': [
      "  const OK = ['a', 'b'];\n  expect([...OK]).toContain((await run()).x);",
    ],
    'a retry loop that swallows through .catch': [
      '  for (let i = 0; i < 3; i++) {\n    const r = await op().catch(() => null);\n    if (r) break;\n  }',
    ],
    'a rejecting timer held in a const, its timeout accepted later': [
      "  const timeout = new Promise((_, reject) => setTimeout(reject, 100));\n  await Promise.race([work(), timeout]).catch(() => 'timeout');",
    ],
    'a sleep behind a bracket-access loop flag': [
      "  const state = { ok: false };\n  while (!state['ok']) {\n    await new Promise((r) => setTimeout(r, 100));\n    state['ok'] = true;\n  }",
    ],
    'fake timers switched on only in the other branch': [
      "  if (mode === 'fake') {\n    vi.useFakeTimers();\n  } else {\n    await new Promise((r) => setTimeout(r, 100));\n  }",
    ],
    'fake timers restored through two helper levels': [
      '  const reset = () => vi.useRealTimers();\n  const cleanup = () => reset();\n  vi.useFakeTimers();\n  cleanup();\n  await new Promise((r) => setTimeout(r, 100));',
    ],
    'a retry until a bracket-access flag': [
      "  const state = { ok: false };\n  while (!state['ok']) {\n    try {\n      await work();\n      state['ok'] = true;\n    } catch {}\n  }",
    ],
    'stamps through a namespace import': [
      '  expect(clock.t1 - clock.t0).toBeLessThan(100);',
      { 'pkg/clock.ts': 'export const t0 = Date.now();\nexport const t1 = Date.now();\n' },
      `import * as clock from './clock.ts';\n`,
    ],
    'an any-of outcome list': [`  const out = await run();\n  expect(['a', 'b']).toContain(out);`],
    toPass: ['  await expect(async () => { expect(await read()).toBe(1); }).toPass();'],
    'a polled callback that acts': [
      `  await expect.poll(async () => { await page.click('#go'); return read(); }).toBe(1);`,
    ],
  };
  for (const [name, [body, extra, imports]] of Object.entries(red)) {
    it(name, () => {
      const tree =
        name === 'node:timers/promises'
          ? {
              'pkg/a.test.ts': `${header}import { setTimeout as delay } from 'node:timers/promises';
it('reads back what it wrote', async () => {
${body}
  expect(await read()).toBe('x');
});
`,
            }
          : withBody(body, extra, imports);
      const problems = verdict(CLEAN, tree);
      if (REPORTED.has(name)) {
        expect(rules(tree)).toContain('race');
        expect(problems).toEqual([]); // `race` is reported, never red
        return;
      }
      expect(problems.length, JSON.stringify(scan(tree))).toBeGreaterThan(0);
      expect(problems.join('\n')).toMatch(/new (sleep|reading|retry)/);
    });
  }

  it("main's membership checks over static lists (fs-streams.test.ts) are reported, never red", () => {
    const tree = withBody(
      "  const flags = await run();\n  const row = 'r';\n  expect(['\"zz\"', '\"\"', '-1', '1.5', '{}'], row).toContain(flags);\n  const GONE = ['unlink'];\n  const CP = ['cpOver'];\n  expect([...GONE, ...CP], row).toContain(flags);",
    );
    expect(rules(tree)).toEqual(['race', 'race']);
    expect(verdict(CLEAN, tree)).toEqual([]);
  });

  it('a new any-of outcome list is reported, never red', () => {
    const tree = withBody(`  const out = await run();\n  expect(['a', 'b']).toContain(out);`);
    expect(rules(tree)).toEqual(['race']);
    expect(verdict(CLEAN, tree)).toEqual([]);
    expect(pinsOf(scan(tree))).toEqual(pinsOf([]));
    const head = { measure, pinsOf, growth };
    expect(sinceBase(head, ROOT, Object.keys(tree), (p: string) => tree[p], pinsOf([]))).toEqual(
      [],
    );
    // A base that still gated `race` (origin/main before this rule went report-only) admits it too.
    const gating = { ...head, growth: () => ['race: t ⟫ x', 'sleep: t ⟫ y'] };
    expect(sinceBase(gating, ROOT, [], () => undefined, pinsOf([]))).toEqual(['sleep: t ⟫ y']);
  });

  it('a per-test retry option, vitest and Playwright, quoted or bound to a const', () => {
    const tree = {
      'pkg/a.test.ts': `${header}it('x', { retry: 2 }, async () => {});\nit('y', { 'retry': 2 }, async () => {});\nconst options = { retry: 3 };\nit('z', options, async () => {});\n`,
      'pkg/b.spec.ts': `import { test } from '@playwright/test';\ntest.describe.configure({ retries: 1 });\n`,
    };
    expect(rules(tree)).toEqual(['retry', 'retry', 'retry', 'retry']);
  });

  it('runner retries other than 0, each kind the I5 audit counts', () => {
    const tree = {
      // a Playwright config at any depth (fixture lanes included), a Vitest config's `retry:`
      'playwright.config.ts': 'export default { retries: process.env.CI ? 2 : 0 };\n',
      'tools/ci/fixtures/lane/playwright.config.ts': 'export default {\n  retries: 1,\n};\n',
      'apps/x/vitest.config.ts': 'export default { test: { retry: 2 } };\n',
      '.github/workflows/ci.yml':
        '- run: playwright test --retries=1\n- run: playwright test --retries 2 --x\n',
      'package.json': `{ "scripts": { "e2e": "playwright test --retries=3" } }\n`,
      // 0 and commented-out settings are none
      'playwright.no-coi.config.ts':
        'export default {\n  // was retries: 2\n  retries: 0, workers: 1 };\n',
      '.github/workflows/nightly.yml': '- run: playwright test --retries=0 # never --retries=2\n',
    };
    expect(scan(tree).map((f) => `${f.rule} ${f.file}:${f.line} ${f.text}`)).toEqual([
      'retry playwright.config.ts:1 export default { retries: process.env.CI ? 2 : 0 };',
      'retry tools/ci/fixtures/lane/playwright.config.ts:2 retries: 1,',
      'retry apps/x/vitest.config.ts:1 export default { test: { retry: 2 } };',
      'retry .github/workflows/ci.yml:1 - run: playwright test --retries=1',
      'retry .github/workflows/ci.yml:2 - run: playwright test --retries 2 --x',
      'retry package.json:1 { "scripts": { "e2e": "playwright test --retries=3" } }',
    ]);
  });

  it('a config turning retries on is new: red against the pins, and unpinnable since the base', () => {
    const lane = (retries: string): Tree => ({
      ...CLEAN,
      'playwright.config.ts': `export default {\n  retries: ${retries},\n};\n`,
    });
    expect(verdict(lane('0'), lane('1'))).toEqual([
      'playwright.config.ts:2 new retry: runner retries: a flake passes unseen (the I5 audit counts it) — retries: 1,',
    ]);
    expect(growth(pinsOf(scan(lane('1'))), pinsOf(scan(lane('0'))))).toEqual([
      'retry:  ⟫ retries: 1,',
    ]);
  });
});

describe('what is not a machine-dependent oracle stays green', () => {
  const green: Record<string, string> = {
    'a turn of the event loop':
      '  await new Promise((r) => setTimeout(r, 0));\n  await new Promise((r) => setImmediate(r));',
    'a short in-loop drain': '  await new Promise((r) => setTimeout(r, 10));',
    'a poll interval': '  while (!(await ready())) await new Promise((r) => setTimeout(r, 100));',
    'a poll with a deadline':
      '  const end = Date.now() + 5000;\n  while (Date.now() < end && !done()) await new Promise((r) => setTimeout(r, 50));',
    'a deadline guard that rejects': `  await Promise.race([work, new Promise((_, reject) => setTimeout(() => reject(new Error('stuck')), 30_000))]);`,
    'a clock bracket':
      '  const t0 = Date.now();\n  const st = await stat();\n  expect(st.mtimeMs).toBeGreaterThanOrEqual(t0);\n  expect(st.mtimeMs).toBeLessThanOrEqual(Date.now());',
    'a unique marker from the clock':
      '  const marker = `m-${Date.now()}`;\n  expect(await read()).toContain(marker);',
    'a loop over items with error collection':
      '  for (const f of files) {\n    try { await parse(f); } catch { bad.push(f); }\n  }',
    'a timer under fake timers':
      '  vi.useFakeTimers();\n  const p = new Promise((r) => setTimeout(r, 300));\n  vi.advanceTimersByTime(300);\n  await p;',
    'a value awaited once, then read':
      "  const settled = await Promise.race([work(), new Promise((_, reject) => setTimeout(reject, 300))]);\n  expect(await settled.text()).toBe('x');",
    'a poll with a deadline held in a const':
      "  const deadline = Date.now() + 5000;\n  while (!(await ready())) {\n    if (Date.now() > deadline) throw new Error('stuck');\n    await new Promise((r) => setTimeout(r, 50));\n  }",
    'a poll with an inline deadline':
      "  const t0 = Date.now();\n  while (!(await ready())) {\n    if (Date.now() - t0 > 5000) throw new Error('stuck');\n    await new Promise((r) => setTimeout(r, 50));\n  }",
    'a timeout rethrown by its catch stays a hang guard':
      '  await Promise.race([work(), new Promise((_, reject) => setTimeout(reject, 100))]).catch((e) => {\n    throw e;\n  });',
    'membership in a set collected from data':
      '  const allowed = new Set([ROOT, ...before.dirs]);\n  for (const d of (await read()).dirs) expect(allowed.has(d)).toBe(true);',
    'a fill until refused, each attempt a new item':
      '  for (let i = 0; i < 64; i++) {\n    const r = await write(`part${i}`).catch((e) => e);\n    if (r !== undefined) break;\n  }',
    'a one-candidate toBeOneOf': `  expect(await run()).toBeOneOf(['a']);`,
    'a constant value against a list': "  const V = 'a';\n  expect(['a', 'b']).toContain(V);",
    'a short wait through two helper levels':
      '  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));\n  const w = (ms: number) => sleep(ms);\n  await w(5);',
    'a one-element list is not a choice': `  expect(['a']).toContain(await run());`,
    'fake timers turned on inside a try around the reading':
      "  try {\n    vi.useFakeTimers({ toFake: ['performance'] });\n    const t0 = performance.now();\n    await vi.advanceTimersByTimeAsync(200);\n    expect(performance.now() - t0).toBe(200);\n  } finally {\n    vi.useRealTimers();\n  }",
    'a clock loop under fake timers':
      '  vi.useFakeTimers();\n  while (Date.now() < 100) {\n    vi.advanceTimersByTime(1);\n  }',
    'a walk up the directories until one has the file':
      "  for (let dir = from; ; dir = dirname(dir)) {\n    try {\n      return await readFile(join(dir, 'x'));\n    } catch {}\n  }",
    'a counter loop whose attempt differs each time':
      '  for (let i = 0; i < 3; i++) {\n    try { await inject(i); } catch {}\n  }',
    'an explicit retry: 0': '  test.describe.configure({ retries: 0 });',
    'a set membership on a collected array': `  const events: string[] = [];\n  await run(events);\n  expect(events).toContain('done');`,
    'a duration under fake timers':
      '  vi.useFakeTimers();\n  const start = Date.now();\n  await vi.advanceTimersByTimeAsync(50);\n  expect(Date.now() - start).toBe(50);',
    'a timer floor: load only lengthens it':
      '  const t0 = Date.now();\n  await new Promise((r) => setTimeout(r, 5));\n  expect(Date.now() - t0).toBeGreaterThanOrEqual(5);',
    'a positive memory reading': '  expect(process.memoryUsage().rss).toBeGreaterThan(0);',
    'a constant named like a reading': '  const elapsedMs = 50;\n  expect(elapsedMs).toBe(50);',
    'a failure count under fault injection':
      '  let failures = 0;\n  for (let i = 0; i < 3; i++) {\n    try {\n      await openWithFault();\n    } catch {\n      failures++;\n    }\n  }',
  };
  for (const [name, body] of Object.entries(green)) {
    it(name, () => expect(scan(withBody(body))).toEqual([]));
  }

  it("a generator's own pacing is reported once, not again where its consumer is awaited", () => {
    const tree = withBody(
      '  async function* slow() {\n    for (let i = 0; i < 3; i++) {\n      await new Promise((r) => setTimeout(r, 50));\n      yield i;\n    }\n  }\n  const p = consume(slow());\n  await p;',
    );
    expect(scan(tree).map((f) => f.text)).toEqual([
      'await new Promise((r) => setTimeout(r, 50)) ⟨50 ms⟩',
    ]);
  });

  it('membership in data the test imports is not an outcome list', () => {
    const tree = withBody(
      `  expect(EDGES).toContainEqual({ from: 'a', to: 'b' });`,
      {
        'pkg/graph.ts': `export const EDGES = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }];\n`,
      },
      `import { EDGES } from './graph.ts';\n`,
    );
    expect(scan(tree)).toEqual([]);
  });

  it('fake timers in a beforeEach of the enclosing describe', () => {
    const tree = {
      'pkg/a.test.ts': `${header}describe('d', () => {\n  beforeEach(() => { vi.useFakeTimers(); });\n  it('t', async () => {\n    const start = Date.now();\n    await vi.advanceTimersByTimeAsync(50);\n    expect(Date.now() - start).toBe(50);\n  });\n});\n`,
    };
    expect(scan(tree)).toEqual([]);
  });

  it('fake timers in a helper defined beside the test do not cover it', () => {
    const tree = withBody(
      '  const prepare = () => {\n    vi.useFakeTimers();\n  };\n  await new Promise((r) => setTimeout(r, 100));',
    );
    expect(rules(tree)).toEqual(['sleep']);
  });

  it('an unused helper inside a hook switches nothing on', () => {
    const tree = {
      'pkg/a.test.ts': `${header}beforeEach(() => {\n  const unused = () => vi.useFakeTimers();\n});\nit('t', async () => {\n  await new Promise((r) => setTimeout(r, 100));\n});\n`,
    };
    expect(rules(tree)).toEqual(['sleep']);
  });

  it('beforeAll fake timers are reset by afterEach for the next test', () => {
    const tree = {
      'pkg/a.test.ts': `${header}beforeAll(() => {\n  vi.useFakeTimers();\n});\nafterEach(() => {\n  vi.useRealTimers();\n});\nit('t', async () => {\n  await new Promise((r) => setTimeout(r, 100));\n});\n`,
    };
    expect(rules(tree)).toEqual(['sleep']);
  });

  it('beforeEach fake timers with an expression body', () => {
    const tree = {
      'pkg/a.test.ts': `${header}beforeEach(() => vi.useFakeTimers());\nafterEach(() => vi.useRealTimers());\nit('t', async () => {\n  const p = new Promise((r) => setTimeout(r, 100));\n  vi.advanceTimersByTime(100);\n  await p;\n});\n`,
    };
    expect(scan(tree)).toEqual([]);
  });

  it('fake timers in a sibling test do not cover this one', () => {
    const tree = {
      'pkg/a.test.ts': `${header}describe('d', () => {\n  it('fake', () => { vi.useFakeTimers(); });\n  it('t', async () => {\n    const start = Date.now();\n    await run();\n    expect(Date.now() - start).toBeLessThan(50);\n  });\n});\n`,
    };
    expect(rules(tree)).toEqual(['reading']);
  });

  it('an aliased test function keeps its own test boundary for fake timers', () => {
    const tree = {
      'pkg/a.test.ts': `${header}const carrier = it;\ndescribe('d', () => {\n  beforeEach(() => { vi.useFakeTimers(); });\n  carrier('real', () => { vi.useRealTimers(); });\n  carrier('t', async () => {\n    const p = new Promise((r) => setTimeout(r, 100));\n    vi.advanceTimersByTime(100);\n    await p;\n  });\n});\n`,
    };
    expect(scan(tree)).toEqual([]);
  });

  it('an afterAll reset does not end a beforeAll switch for the tests it follows', () => {
    const tree = {
      'pkg/a.test.ts': `${header}beforeAll(() => { vi.useFakeTimers(); });\nafterAll(() => { vi.useRealTimers(); });\nit('a', () => {});\nit('t', async () => {\n  const start = Date.now();\n  await vi.advanceTimersByTimeAsync(50);\n  expect(Date.now() - start).toBe(50);\n});\n`,
    };
    expect(scan(tree)).toEqual([]);
  });

  it('a duration reassigned from a fake clock', () => {
    const tree = withBody(
      '  vi.useFakeTimers();\n  let elapsed = 0;\n  const start = Date.now();\n  await vi.advanceTimersByTimeAsync(50);\n  elapsed = Date.now() - start;\n  expect(elapsed).toBe(50);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('a result object filled through a forwarding helper is read', () => {
    const tree = withBody(
      '  function inner(o: { elapsedMs: number }) {\n    o.elapsedMs = Date.now();\n  }\n  function fill(o: { elapsedMs: number }) {\n    inner(o);\n  }\n  const r = { elapsedMs: 0 };\n  fill(r);\n  expect(r.elapsedMs).toBeLessThan(100);',
    );
    expect(rules(tree)).toEqual(['reading']);
  });

  it('a result object forwarded to a function out of sight is read', () => {
    const tree = withBody(
      '  function fill(p: { elapsedMs: number }) {\n    opaque(p);\n  }\n  const r = { elapsedMs: 0 };\n  fill(r);\n  expect(r.elapsedMs).toBeLessThan(100);',
    );
    expect(rules(tree)).toEqual(['reading']);
  });

  it('an object calling its own method on itself does not loop', () => {
    const tree = withBody(
      '  const o = { elapsedMs: 50, read(x: { elapsedMs: number }) { return x.elapsedMs; } };\n  o.read(o);\n  expect(o.elapsedMs).toBe(50);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('a constant asserted by expect stays constant', () => {
    const tree = withBody(
      '  const T = { settle: 5 };\n  expect(cfg()).toEqual(T);\n  expect(spy).toHaveBeenCalledWith(T);\n  await new Promise((r) => setTimeout(r, T.settle));',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('a recursive helper is derived once, not along every call path', () => {
    const tree = withBody(
      "  function walk(n: { kind: string; a?: unknown; b?: unknown; c?: unknown }): string[] {\n    if (!n) return [];\n    if (n.kind === 'f') return [n.kind];\n    return [...walk(n.a as never), ...walk(n.b as never), ...walk(n.c as never)];\n  }\n  expect([['a'], []]).toContainEqual(walk(await snapshot()));",
    );
    // Exponential before: the test's own timeout catches a regression.
    expect(rules(tree)).toEqual(['race']);
  });

  it('a constant fixture handed to a reader stays constant', () => {
    const tree = withBody(
      '  const fixture = { elapsedMs: 50 };\n  JSON.stringify(fixture);\n  Object.freeze(fixture);\n  const show = (o: { elapsedMs: number }) => String(o.elapsedMs);\n  show(fixture);\n  expect(fixture.elapsedMs).toBe(50);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('a result object a helper fills is read, not a constant', () => {
    const tree = withBody(
      '  async function timeInto(o: { elapsedMs: number }) {\n    const t0 = Date.now();\n    await run();\n    o.elapsedMs = Date.now() - t0;\n  }\n  const r = { elapsedMs: 0 };\n  await timeInto(r);\n  expect(r.elapsedMs).toBeLessThan(100);',
    );
    expect(rules(tree)).toEqual(['reading']);
  });

  it('constant fixture fields named like readings', () => {
    const tree = withBody(
      '  const stats = { elapsedMs: 50, rss: 100 };\n  expect(stats.elapsedMs).toBe(50);\n  expect(stats.rss).toBe(100);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('fake timers with shorthand options', () => {
    const tree = withBody(
      '  const now = 0;\n  vi.useFakeTimers({ now });\n  const start = Date.now();\n  await vi.advanceTimersByTimeAsync(50);\n  expect(Date.now() - start).toBe(50);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it('a helper with overload signatures or a declare function does not crash the scan', () => {
    const tree = withBody(
      `  expect(size('x')).toBe(1);\n  await wait('x');\n  expect(probe()).toBe(1);`,
      {
        'pkg/helpers/size.ts':
          'export function size(a: string): number;\nexport function size(a: unknown) { return 1; }\nexport function wait(a: string): Promise<void>;\nexport function wait(a: unknown) { return Promise.resolve(); }\nexport declare function probe(): number;\n',
      },
      `import { size, wait, probe } from './helpers/size.ts';\n`,
    );
    expect(scan(tree)).toEqual([]);
  });
});

describe('an annotation passes only a real margin', () => {
  const timed = (annotation: string, bound = '500') =>
    withBody(
      `  const t0 = performance.now();\n  await run();\n  ${annotation}\n  expect(performance.now() - t0).toBeLessThan(${bound});`,
    );
  it('passes observed vs bound at ≥ the stated margin ≥ 2×', () => {
    expect(scan(timed('// physical: observed 120 ms, margin 4× (CI run 123, linux-x64)'))).toEqual(
      [],
    );
  });
  it('refuses a margin the bound does not give', () => {
    const [f] = scan(timed('// physical: observed 400 ms, margin 2× (CI run 123)'));
    expect(f?.detail).toMatch(/gives 1\.25×/);
  });
  it('refuses a margin under 2×', () => {
    expect(scan(timed('// physical: observed 300 ms, margin 1.5× (CI run 123)'))).toHaveLength(1);
  });
  it('refuses an observed zero (an infinite margin)', () => {
    expect(scan(timed('// physical: observed 0 ms, margin 99999× (x)', '1'))).toHaveLength(1);
  });
  it('refuses a bound under 2× of observed, whatever margin is claimed', () => {
    expect(scan(timed('// physical: observed 100 ms, margin 2× (x)', '190'))).toHaveLength(1);
  });
  it('refuses an annotation with no reference', () => {
    expect(scan(timed('// physical: observed 120 ms, margin 4× ()'))).toHaveLength(1);
  });
  it('refuses an annotation on a reading with no margin (equality)', () => {
    const tree = withBody(
      '  const { rss } = process.memoryUsage();\n  // physical: observed 100, margin 9× (anything)\n  expect(rss).toBe(100);',
    );
    expect(scan(tree).map((f) => f.detail)).toEqual([
      'a clock/RSS/heap quantity reaches a verdict with no constant bound to carry a margin',
    ]);
  });
  it('refuses an annotation on a bound that is not a constant', () => {
    const tree = withBody(
      '  const a = Date.now();\n  await run();\n  const b = Date.now();\n  // physical: observed 1, margin 9× (x)\n  expect(b - a).toBeLessThan(limitOf());',
    );
    expect(rules(tree)).toEqual(['reading']);
  });
  it('a race passes only with an invariant naming an existing parity path', () => {
    const race = (note: string, extra: Tree = {}) =>
      withBody(
        `  const out = await run();\n  ${note}\n  expect(['a', 'b']).toContain(out);`,
        extra,
      );
    const parity = { 'tools/node-parity-runner/cases/x.test.ts': `${header}it('x', () => {});\n` };
    expect(
      rules(
        race(
          '// invariant: Node orders a before b or b before a; parity: tools/node-parity-runner/cases/x.test.ts',
          parity,
        ),
      ),
    ).toEqual([]);
    expect(
      scan(race('// invariant: either order; parity: tools/nowhere.test.ts'))[0]?.detail,
    ).toMatch(/not a test file in the repo/);
    expect(
      scan(race('// invariant: anything; parity: package.json', { 'package.json': '{}' }))[0]
        ?.detail,
    ).toMatch(/not a test file in the repo/);
    expect(rules(race('// invariant: either order'))).toEqual(['race']);
    expect(scan(race('// invariant: either order; parity: pkg/a.test.ts'))[0]?.detail).toMatch(
      /not a test file in the repo/,
    );
  });
});

describe('the pin list cannot be laundered', () => {
  const PINNED = withBody('  await new Promise((r) => setTimeout(r, 300));');
  const pins = pinsOf(scan(PINNED));

  it('a pinned violation passes; fixing it demands removing the pin', () => {
    expect(compare(scan(PINNED), pins)).toEqual([]);
    expect(compare(scan(CLEAN), pins).join()).toMatch(/no longer found/);
  });

  it('a second copy of a pinned line is new', () => {
    const twice = withBody(
      '  await new Promise((r) => setTimeout(r, 300));\n  await new Promise((r) => setTimeout(r, 300));',
    );
    expect(compare(scan(twice), pins).join()).toMatch(/new sleep/);
  });

  it("weakening a reading's derivation is a new violation", () => {
    const at = (div: string, limit: number) =>
      withBody(
        `  const before = process.memoryUsage().heapUsed;\n  await run();\n  const grownMb = (process.memoryUsage().heapUsed - before) / ${div};\n  const LIMIT = ${limit};\n  const small = grownMb < LIMIT;\n  expect(grownMb).toBeLessThan(64);\n  expect(small).toBe(true);`,
      );
    const base = pinsOf(scan(at('(1 << 20)', 64)));
    expect(compare(scan(at('(1 << 20)', 64)), base)).toEqual([]);
    expect(compare(scan(at('(1 << 24)', 64)), base).join()).toMatch(/new reading/);
    expect(compare(scan(at('(1 << 20)', 640)), base).join()).toMatch(/new reading/);
  });

  it('moving a pinned line into another test of an aliased test function is new', () => {
    const at = (where: 'first' | 'second') => {
      const sleep = '    await new Promise((r) => setTimeout(r, 300));\n';
      return {
        'pkg/a.test.ts': `${header}const carrier = it;\ndescribe('d', () => {\n  carrier('fixed one', async () => {\n${where === 'first' ? sleep : ''}  });\n  carrier('brand new test', async () => {\n${where === 'second' ? sleep : ''}  });\n});\n`,
      };
    };
    expect(scan(at('first')).map((f) => f.test)).toEqual(['d › fixed one']);
    expect(compare(scan(at('second')), pinsOf(scan(at('first')))).join()).toMatch(/new sleep/);
  });

  it('a test function extended from an imported one keeps its title', () => {
    const tree = {
      'pkg/a.spec.ts': `import { test as base } from '@playwright/test';\nconst test = base.extend({});\ntest.describe('d', () => {\n  test('t', async () => {\n    await new Promise((r) => setTimeout(r, 300));\n  });\n});\n`,
    };
    expect(scan(tree).map((f) => f.test)).toEqual(['d › t']);
  });

  it('weakening a destructured, reassigned or helper-bound measurement is new', () => {
    const lag = (div: string) =>
      withBody(
        `  async function withLag(work: () => Promise<void>) {\n    let maxLagMs = 0;\n    const last = Date.now();\n    await work();\n    maxLagMs = Math.max(maxLagMs, (Date.now() - last) ${div});\n    return { maxLagMs };\n  }\n  const { maxLagMs } = await withLag(run);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    expect(compare(scan(lag('/ 1000')), pinsOf(scan(lag('')))).join()).toMatch(/new reading/);
    const later = (div: string) =>
      withBody(
        `  let elapsed = 0;\n  const start = Date.now();\n  await run();\n  elapsed = (Date.now() - start)${div};\n  expect(elapsed).toBeLessThan(250);`,
      );
    expect(compare(scan(later(' / 1000')), pinsOf(scan(later('')))).join()).toMatch(/new reading/);
    const bound = (limit: number) =>
      withBody(
        `  const LIMIT = ${limit};\n  function bound() { return LIMIT; }\n  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(bound());`,
      );
    expect(compare(scan(bound(10)), pinsOf(scan(bound(1)))).join()).toMatch(/new reading/);
  });

  it('weakening a measurement by a compound or property write is new', () => {
    const prop = (w: string) =>
      withBody(
        `  const outcome = { ms: 0 };\n  const start = Date.now();\n  await run();\n  outcome.ms = Date.now() - start;\n${w}  expect(outcome.ms).toBeLessThan(50);`,
      );
    expect(compare(scan(prop('  outcome.ms /= 1000;\n')), pinsOf(scan(prop('')))).join()).toMatch(
      /new reading/,
    );
    const op = (o: string) =>
      withBody(
        `  let elapsed = 0;\n  const start = Date.now();\n  await run();\n  elapsed ${o} Date.now() - start;\n  expect(elapsed).toBeLessThan(250);`,
      );
    expect(compare(scan(op('/=')), pinsOf(scan(op('+=')))).join()).toMatch(/new reading/);
  });

  it('weakening samples pushed, iterated, or measured by a nested helper is new', () => {
    const pushed = (div: string) =>
      withBody(
        `  const times: number[] = [];\n  const t0 = performance.now();\n  await run();\n  times.push((performance.now() - t0)${div});\n  for (const ms of times) expect(ms).toBeLessThan(100);\n  expect(Math.max(...times)).toBeLessThan(100);`,
      );
    const before = scan(pushed(''));
    expect(before.length).toBe(2);
    expect(compare(scan(pushed(' / 1000')), pinsOf(before)).join()).toMatch(/new reading/);
    const nested = (factor: number) =>
      withBody(
        `  const rssBytes = (pid: number) => (rssKb(pid) ?? 0) * ${factor};\n  const sample = () => ({ rss: rssBytes(1) });\n  const { rss } = sample();\n  expect(rss).toBeLessThan(64 * 1024 * 1024);`,
      );
    expect(compare(scan(nested(4096)), pinsOf(scan(nested(1024)))).join()).toMatch(/new reading/);
  });

  it("raising a caller's argument for a helper's unknown delay is new", () => {
    const at = (gap: number) =>
      withBody(
        `  function slowBody(parts: string[], gapMs: number) {\n    return new ReadableStream({\n      async pull(c) {\n        await new Promise((r) => setTimeout(r, gapMs));\n        c.enqueue(parts.shift());\n      },\n    });\n  }\n  await consume(slowBody(['a'], ${gap}));`,
      );
    expect(compare(scan(at(30)), pinsOf(scan(at(10)))).join()).toMatch(/new sleep/);
  });

  it("raising an argument to a renamed or aliased helper's unknown delay is new", () => {
    const at = (gap: number, call: string, imports: string) =>
      withBody(
        `  await consume(${call}(['a'], ${gap}));`,
        {
          'pkg/helpers/body.ts':
            'export function slowBody(parts: string[], gapMs: number) {\n  return new ReadableStream({\n    async pull(c) {\n      await new Promise((r) => setTimeout(r, gapMs));\n      c.enqueue(parts.shift());\n    },\n  });\n}\n',
        },
        imports,
      );
    const renamed = `import { slowBody as makeBody } from './helpers/body.ts';\n`;
    expect(
      compare(
        scan(at(3000, 'makeBody', renamed)),
        pinsOf(scan(at(30, 'makeBody', renamed))),
      ).join(),
    ).toMatch(/new sleep/);
    const aliased = `import { slowBody } from './helpers/body.ts';\nconst make = slowBody;\n`;
    expect(
      compare(scan(at(3000, 'make', aliased)), pinsOf(scan(at(30, 'make', aliased)))).join(),
    ).toMatch(/new sleep/);
  });

  it('weakening a result a helper writes, or the condition picking its return, is new', () => {
    const take = (div: string) =>
      withBody(
        `  const t0 = Date.now();\n  function take(out: { elapsedMs: number }) {\n    out.elapsedMs = (Date.now() - t0)${div};\n  }\n  const out = { elapsedMs: 0 };\n  take(out);\n  expect(out.elapsedMs).toBeLessThan(100);`,
      );
    expect(compare(scan(take(' / 1000')), pinsOf(scan(take('')))).join()).toMatch(/new reading/);
    const pick = (mode: boolean) =>
      withBody(
        `  const mode = ${mode};\n  function elapsed(t0: number) {\n    if (mode) return (Date.now() - t0) / 1000;\n    return Date.now() - t0;\n  }\n  const t0 = Date.now();\n  const ms = elapsed(t0);\n  expect(ms).toBeLessThan(100);`,
      );
    expect(compare(scan(pick(true)), pinsOf(scan(pick(false)))).join()).toMatch(/new reading/);
  });

  it("raising an argument to a default-imported helper's unknown delay is new", () => {
    const at = (gap: number) =>
      withBody(
        `  await consume(makeBody(${gap}));`,
        {
          'pkg/helpers/body.ts':
            'export default function slowBody(gapMs: number) {\n  return new ReadableStream({\n    async pull(c) {\n      await new Promise((r) => setTimeout(r, gapMs));\n      c.enqueue(1);\n    },\n  });\n}\n',
        },
        `import makeBody from './helpers/body.ts';\n`,
      );
    expect(compare(scan(at(3000)), pinsOf(scan(at(30)))).join()).toMatch(/new sleep/);
  });

  it('weakening a namespace-imported helper the reading comes from is new', () => {
    const at = (div: string) =>
      withBody(
        '  timing.mark();\n  await run();\n  expect(timing.elapsed()).toBeLessThan(100);',
        {
          'pkg/helpers/time.ts': `let start = 0;\nexport function mark() { start = Date.now(); }\nexport function elapsed() { return (Date.now() - start)${div}; }\n`,
        },
        `import * as timing from './helpers/time.ts';\n`,
      );
    expect(compare(scan(at(' / 1000')), pinsOf(scan(at('')))).join()).toMatch(/new reading/);
  });

  it('a shared helper re-keys a reading only through the field it returns', () => {
    const at = (extra: string, ms: string) =>
      withBody(
        '  const { ms } = await consumer(`a`);\n  expect(ms).toBeLessThan(5000);\n  const r = await consumer(`b`);\n  expect(r.ms).toBeLessThan(5000);',
        {
          'pkg/helpers/consumer.ts': `export async function consumer(body: string) {\n  const script = \`run(\${body});${extra}\`;\n  const started = Date.now();\n  const value = await spawn(script);\n  return { value, ms: ${ms} };\n}\n`,
        },
        `import { consumer } from './helpers/consumer.ts';\n`,
      );
    const base = scan(at('', 'Date.now() - started'));
    expect(base.length).toBe(2);
    expect(scan(at(' const pid = 1;', 'Date.now() - started')).map(keyOf)).toEqual(base.map(keyOf));
    const weaker = compare(scan(at('', '(Date.now() - started) / 1000')), pinsOf(base));
    expect(weaker.filter((p) => /new reading/.test(p)).length).toBe(2);
  });

  it("a line of a shared harness's own script keeps a verdict's key elsewhere; the caller's guest does not", () => {
    const at = (extra: string, div: number) =>
      withBody(
        `  const { value } = await consumer(\`out({ rssMb: rss() / ${div} })\`);\n  const v = value as { rssMb: number };\n  expect(v.rssMb).toBeLessThanOrEqual(512);`,
        {
          'pkg/helpers/consumer.ts': `export async function consumer(body: string) {\n  const script = \`const now = () => performance.now()${extra};\\nrun(\${body});\`;\n  const child = spawn(script);\n  let stdout = '';\n  child.stdout.setEncoding('utf8').on('data', (d: string) => {\n    stdout += d;\n  });\n  await once(child, 'exit');\n  return { value: JSON.parse(stdout).value };\n}\n`,
        },
        "import { consumer } from './helpers/consumer.ts';\n",
      );
    const base = scan(at('', 1024));
    expect(base.map((f) => f.rule)).toEqual(['reading']);
    expect(scan(at(' + 0', 1024)).map(keyOf)).toEqual(base.map(keyOf));
    expect(compare(scan(at('', 4096)), pinsOf(base)).join()).toMatch(/new reading/);
  });

  it('a clock stamp moved past the work it measures is new', () => {
    const at = (before: string, after: string) =>
      withBody(
        `${before}  await run();\n${after}  expect(Date.now() - started).toBeLessThan(61_000);`,
      );
    const stamp = '  const started = Date.now();\n';
    expect(compare(scan(at('', stamp)), pinsOf(scan(at(stamp, '')))).join()).toMatch(/new reading/);
  });

  it('weakening the guest script a helper call is handed is new', () => {
    const at = (div: number) =>
      withBody(
        `  const { value } = await consumer(\`out({ rssMb: rss() / ${div} })\`);\n  const v = value as { rssMb: number };\n  expect(v.rssMb).toBeLessThanOrEqual(512);`,
        {
          'pkg/helpers/consumer.ts':
            "export async function consumer(body: string) {\n  let stdout = '';\n  const child = spawn(`run(${body})`);\n  child.stdout.on('data', (d: string) => {\n    stdout += d;\n  });\n  await once(child, 'exit');\n  return { value: JSON.parse(stdout).value };\n}\n",
        },
        `import { consumer } from './helpers/consumer.ts';\n`,
      );
    expect(compare(scan(at(1048576)), pinsOf(scan(at(1024)))).join()).toMatch(/new reading/);
  });

  it("another file's call of a helper with an inner closure, or one filling a result, keeps this test's keys", () => {
    const helpers = {
      'pkg/helpers/tree.ts':
        "export function total(src: { kids(n: string): string[] }) {\n  const seen: string[] = [];\n  const walk = (node: string) => {\n    for (const k of src.kids(node)) {\n      seen.push(k);\n      walk(k);\n    }\n  };\n  walk('/');\n  return seen.length;\n}\n",
      'pkg/helpers/time.ts':
        'export async function timeInto(out: { elapsedMs: number }, work: () => Promise<void>, scale = 1) {\n  const t0 = Date.now();\n  await work();\n  out.elapsedMs = (Date.now() - t0) / scale;\n}\n',
    };
    const a = `${header}import { total } from './helpers/tree.ts';\nimport { timeInto } from './helpers/time.ts';\nit('t', async () => {\n  const r = { elapsedMs: 0 };\n  await timeInto(r, run);\n  expect(r.elapsedMs).toBeLessThan(100);\n  const start = Date.now();\n  const n = total(source);\n  expect(Date.now() - start + n).toBeLessThan(100);\n});\n`;
    const keys = (b: string) =>
      scan({ ...helpers, 'pkg/a.test.ts': a, 'pkg/b.test.ts': b })
        .filter((f) => f.file === 'pkg/a.test.ts')
        .map(keyOf);
    const before = keys(`${header}it('u', () => {});\n`);
    expect(before.length).toBe(2);
    expect(
      keys(
        `${header}import { total } from './helpers/tree.ts';\nimport { timeInto } from './helpers/time.ts';\nit('u', async () => {\n  total({ kids: () => [] });\n  const o = { elapsedMs: 0 };\n  await timeInto(o, run, 1000);\n});\n`,
      ),
    ).toEqual(before);
  });

  it("a parameter rebound inside a helper leaves the caller's constant", () => {
    const tree = withBody(
      '  const CFG = { limitMs: 100 };\n  function withDefaults(o: { limitMs: number }) {\n    o = { ...o };\n    return o;\n  }\n  withDefaults(CFG);\n  const start = Date.now();\n  await run();\n  // physical: observed 40, margin 2.5× (local runs)\n  expect(Date.now() - start).toBeLessThan(CFG.limitMs);',
    );
    expect(scan(tree)).toEqual([]);
  });

  it("weakening a helper's second fill, or the sampler deciding a write, is new", () => {
    const twice = (scale: number) =>
      withBody(
        `  async function collect(out: { elapsedMs: number }, scale: number) {\n    const start = performance.now();\n    await run();\n    out.elapsedMs = (performance.now() - start) / scale;\n  }\n  const r = { elapsedMs: 0 };\n  await collect(r, 1);\n  await collect(r, ${scale});\n  expect(r.elapsedMs).toBeLessThan(100);`,
      );
    expect(compare(scan(twice(1000)), pinsOf(scan(twice(1)))).join()).toMatch(/new reading/);
    // Three fills: each pass through a fill rebuilds equal envs — linear, not 3^16.
    const thrice = (scale: number) =>
      withBody(
        `  async function collect(out: { elapsedMs: number }, scale: number) {\n    const start = performance.now();\n    await run();\n    out.elapsedMs = (performance.now() - start) / scale;\n  }\n  const r = { elapsedMs: 0 };\n  await collect(r, 1);\n  await collect(r, 1);\n  await collect(r, ${scale});\n  expect(r.elapsedMs).toBeLessThan(100);`,
      );
    expect(compare(scan(thrice(1000)), pinsOf(scan(thrice(1)))).join()).toMatch(/new reading/);
    const looped = (list: string, guard: string) =>
      withBody(
        `  let maxMs = 0;\n  for (const n of ${list}) {\n    const s = performance.now();\n    await run(n);\n    ${guard} && (maxMs = Math.max(maxMs, performance.now() - s));\n  }\n  expect(maxMs).toBeLessThan(250);`,
      );
    const base = pinsOf(scan(looped('[1, 2, 3]', 'n > 0')));
    expect(compare(scan(looped('[]', 'n > 0')), base).join()).toMatch(/new reading/);
    expect(compare(scan(looped('[1, 2, 3]', 'n > 9')), base).join()).toMatch(/new reading/);
    const sampled = (every: number) =>
      withBody(
        `  async function withLag(work: () => Promise<void>) {\n    let maxLagMs = 0;\n    let last = performance.now();\n    const timer = setInterval(() => {\n      const now = performance.now();\n      maxLagMs = Math.max(maxLagMs, now - last - 10);\n      last = now;\n    }, ${every});\n    await work();\n    clearInterval(timer);\n    return { maxLagMs };\n  }\n  const { maxLagMs } = await withLag(run);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    expect(compare(scan(sampled(60_000)), pinsOf(scan(sampled(10)))).join()).toMatch(/new reading/);
    // The sampler cancelled before the work it is to sample (limits.test.ts withLag's shape).
    const cancelled = (early: string) =>
      withBody(
        `  async function withLag(work: () => Promise<void>) {\n    let maxLagMs = 0;\n    let last = performance.now();\n    const timer = setInterval(() => {\n      const now = performance.now();\n      maxLagMs = Math.max(maxLagMs, now - last - 10);\n      last = now;\n    }, 10);\n${early}    try {\n      return { value: await work(), maxLagMs };\n    } finally {\n      clearInterval(timer);\n    }\n  }\n  const { maxLagMs } = await withLag(run);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    expect(
      compare(scan(cancelled('    clearInterval(timer);\n')), pinsOf(scan(cancelled('')))).join(),
    ).toMatch(/new reading/);
    // Cancelled inside the `try`, before the work: the window is cut in source order.
    const inTry = (head: string, fin: string) =>
      withBody(
        `  async function withLag(work: () => Promise<void>) {\n    let maxLagMs = 0;\n    let last = performance.now();\n    const timer = setInterval(() => {\n      const now = performance.now();\n      maxLagMs = Math.max(maxLagMs, now - last - 10);\n      last = now;\n    }, 10);\n    try {\n${head}      return { value: await work(), maxLagMs };\n    } finally {\n${fin}    }\n  }\n  const { maxLagMs } = await withLag(run);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    const kept = pinsOf(scan(inTry('', '      clearInterval(timer);\n')));
    for (const [head, fin] of [
      ['      clearInterval(timer);\n', '      clearInterval(timer);\n'],
      ['      clearInterval(timer);\n', ''],
    ])
      expect(compare(scan(inTry(head, fin)), kept).join()).toMatch(/new reading/);
    // A named sampler cancelling itself, or returning early, from its own body.
    const selfStop = (stop: string) =>
      withBody(
        `  let peakMb = 0;\n  const sample = (): void => {\n${stop}    peakMb = Math.max(peakMb, rssKb(pid) / 1024);\n  };\n  const sampler = setInterval(sample, 20);\n  await run();\n  clearInterval(sampler);\n  expect(peakMb).toBeLessThan(896);`,
      );
    const whole = pinsOf(scan(selfStop('')));
    for (const stop of ['    clearInterval(sampler);\n', '    if (peakMb > 0) return;\n'])
      expect(compare(scan(selfStop(stop)), whole).join()).toMatch(/new reading/);
    // A field added to the result is not the window.
    const plain = cancelled('');
    const debug = {
      ...plain,
      'pkg/a.test.ts': plain['pkg/a.test.ts'].replace('maxLagMs };', 'maxLagMs, debug: 1 };'),
    };
    expect(debug['pkg/a.test.ts']).toContain('debug: 1');
    expect(scan(debug).map(keyOf)).toEqual(scan(plain).map(keyOf));
  });

  it('a sampler handed by name, or a field built before the work it waits on, is new', () => {
    const named = (every: number) =>
      withBody(
        `  let maxLagMs = 0;\n  let last = performance.now();\n  const sample = () => {\n    const now = performance.now();\n    maxLagMs = Math.max(maxLagMs, now - last - 10);\n    last = now;\n  };\n  const timer = setInterval(sample, ${every});\n  await run();\n  clearInterval(timer);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    expect(compare(scan(named(60_000)), pinsOf(scan(named(10)))).join()).toMatch(/new reading/);
    // A function declaration, an RSS helper named for what it returns (limits.test.ts peakMb).
    const declared = (every: number) =>
      withBody(
        `  let peakMb = 0;\n  function sample(): void {\n    const kb = rssKb(pid);\n    if (kb !== null) peakMb = Math.max(peakMb, kb / 1024);\n  }\n  const sampler = setInterval(sample, ${every});\n  await run();\n  clearInterval(sampler);\n  expect(peakMb).toBeLessThan(896);`,
      );
    expect(scan(declared(20)).map((f) => f.rule)).toEqual(['reading']);
    expect(compare(scan(declared(60_000)), pinsOf(scan(declared(20)))).join()).toMatch(
      /new reading/,
    );
    // Sampling started only after the work; the RSS helper through an alias.
    const late = withBody(
      '  let peakMb = 0;\n  function sample(): void {\n    const kb = rssKb(pid);\n    if (kb !== null) peakMb = Math.max(peakMb, kb / 1024);\n  }\n  await run();\n  const sampler = setInterval(sample, 20);\n  clearInterval(sampler);\n  expect(peakMb).toBeLessThan(896);',
    );
    expect(compare(scan(late), pinsOf(scan(declared(20)))).join()).toMatch(/new reading/);
    for (const alias of [
      ["import { rssKb as readKb } from './support.ts';\n", ''],
      ['', '  const readKb = rssKb;\n'],
    ])
      expect(
        scan(
          withBody(
            `${alias[1]}  expect(readKb(pid)).toBeLessThan(896);`,
            {
              'pkg/support.ts': 'export function rssKb(pid: number): number {\n  return pid;\n}\n',
            },
            alias[0],
          ),
        ).map((f) => f.rule),
      ).toEqual(['reading']);
    // RSS by its source, however the helper is named: `ps -o rss=`.
    expect(
      scan(
        withBody(
          '  expect(readPs(1) ?? 0).toBeLessThan(896);',
          {
            'pkg/support.ts':
              "import { execFileSync } from 'node:child_process';\nexport function readPs(pid: number): number | null {\n  const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim();\n  return out === '' ? null : Number(out);\n}\n",
          },
          "import { readPs } from './support.ts';\n",
        ),
      ).map((f) => f.rule),
    ).toEqual(['reading']);
    // Registered in a `try` whose `finally` cancels it: the window is the rest of that block.
    const tried = (work: string) =>
      withBody(
        `  let peakMb = 0;\n  let sampler: ReturnType<typeof setInterval> | undefined;\n  try {\n    sampler = setInterval(() => {\n      peakMb = Math.max(peakMb, rssKb(pid) / 1024);\n    }, 20).unref();\n${work}  } finally {\n    clearInterval(sampler);\n  }\n  expect(peakMb).toBeLessThan(896);`,
      );
    expect(compare(scan(tried('')), pinsOf(scan(tried('    await run();\n')))).join()).toMatch(
      /new reading/,
    );
    // Which arm runs: `default:` by every case, `catch` by its `try`.
    const arms = (kase: string, tried: string) =>
      withBody(
        `  let ms = 0;\n  const s = performance.now();\n  switch (mode()) {\n    case ${kase}:\n      break;\n    default:\n      ms = performance.now() - s;\n  }\n  try {\n    ${tried};\n  } catch {\n    ms = performance.now() - s;\n  }\n  expect(ms).toBeLessThan(100);`,
      );
    const armed = pinsOf(scan(arms("'a'", 'await run()')));
    expect(compare(scan(arms("'b'", 'await run()')), armed).join()).toMatch(/new reading/);
    expect(compare(scan(arms("'a'", 'await run(1)')), armed).join()).toMatch(/new reading/);
    const built = (result: string) =>
      withBody(
        `  async function withLag(work: () => Promise<void>) {\n    let maxLagMs = 0;\n    let last = performance.now();\n    const timer = setInterval(() => {\n      const now = performance.now();\n      maxLagMs = Math.max(maxLagMs, now - last - 10);\n      last = now;\n    }, 10);\n    const r = ${result};\n    clearInterval(timer);\n    return r;\n  }\n  const { maxLagMs } = await withLag(run);\n  expect(maxLagMs).toBeLessThan(250);`,
      );
    expect(
      compare(
        scan(built('{ maxLagMs, value: await work() }')),
        pinsOf(scan(built('{ value: await work(), maxLagMs }'))),
      ).join(),
    ).toMatch(/new reading/);
  });

  it("the workload a sampler watches, and an outcome literal's spacing, are the key", () => {
    const sized = (n: number) =>
      withBody(
        `  const running = runCode(\`new Array(2 ** ${n}).fill(0)\`);\n  let peakMb = 0;\n  const sample = (): void => {\n    peakMb = Math.max(peakMb, rssKb(pid) / 1024);\n  };\n  const sampler = setInterval(sample, 20);\n  await running.finally(() => clearInterval(sampler));\n  expect(peakMb).toBeLessThan(896);`,
      );
    expect(compare(scan(sized(26)), pinsOf(scan(sized(28)))).join()).toMatch(/new reading/);
    const outcome = (text: string) =>
      withBody(`  const got = await run();\n  expect(['t1,exit,p', '${text}']).toContain(got);`);
    expect(scan(outcome('p  cut off')).map(keyOf)).not.toEqual(
      scan(outcome('p cut off')).map(keyOf),
    );
  });

  it('literals by their own tokens: spacing in nested templates and after a regex counts, CRLF does not', () => {
    const race = (list: string) =>
      withBody(`  const got = await run();\n  expect([${list}]).toContain(got);`);
    const differ = (a: string, b: string) =>
      expect(scan(race(b)).map(keyOf)).not.toEqual(scan(race(a)).map(keyOf));
    differ("`x ${`a b`}`, 'y'", "`x ${`a  b`}`, 'y'");
    differ("/'/.source, 'p cut off'", "/'/.source, 'p  cut off'");
    differ("String.raw`a\nb`, 'y'", "String.raw`a\u2424b`, 'y'");
    const lf = race("`a\nb`, 'y'");
    const crlf = { 'pkg/a.test.ts': lf['pkg/a.test.ts'].replace(/\n/g, '\r\n') };
    expect(scan(crlf).map(keyOf)).toEqual(scan(lf).map(keyOf));
  });

  it("a sampler's window enters a shared helper with its own call's arguments", () => {
    const helper = {
      'pkg/helpers/settle.ts': 'export async function settle(x: number) {\n  return x * 2;\n}\n',
    };
    const imports = "import { settle } from './helpers/settle.ts';\n";
    const a = `${header}${imports}it('t', async () => {\n  await settle(1);\n  let peakMb = 0;\n  const sample = (): void => {\n    peakMb = Math.max(peakMb, rssKb(pid) / 1024);\n  };\n  const sampler = setInterval(sample, 20);\n  await run();\n  clearInterval(sampler);\n  expect(peakMb).toBeLessThan(896);\n});\n`;
    const keys = (other: string) =>
      scan({
        ...helper,
        'pkg/a.test.ts': a,
        'pkg/b.test.ts': `${header}${imports}it('u', async () => {\n  ${other};\n});\n`,
      })
        .filter((f) => f.file === 'pkg/a.test.ts')
        .map(keyOf);
    expect(keys('await settle(1)')).toHaveLength(1);
    expect(keys('await settle(7)')).toEqual(keys('await settle(1)'));
  });

  it("a label in a sibling subscription's callback keeps a race's key", () => {
    const at = (label: string) =>
      withBody(
        `  const timeline: string[] = [];\n  const seen: (readonly string[])[] = [];\n  const stopFiles = files.subscribe((s: readonly string[]) => {\n    seen.push(s);\n  });\n  const stopScm = scm.subscribe(() => {\n    timeline.push('${label}');\n  });\n  const frozen = Object.freeze(timeline.slice());\n  await run(frozen, stopFiles, stopScm);\n  for (const snapshot of seen) expect([['a'], []]).toContainEqual(snapshot);`,
      );
    expect(scan(at('scm:publish')).map((f) => f.rule)).toEqual(['race']);
    expect(scan(at('scm:publish-debug')).map(keyOf)).toEqual(scan(at('scm:publish')).map(keyOf));
  });

  it('a write to another field of the object a verdict reads keeps its key', () => {
    const at = (label: string) =>
      withBody(
        `  const r = { elapsedMs: 0, log: [] as string[], label: '' };\n  const start = Date.now();\n  await run();\n  r.elapsedMs = Date.now() - start;\n  r.log.push('${label}');\n  r.label = '${label}';\n  expect(r.elapsedMs).toBeLessThan(100);`,
      );
    expect(scan(at('b')).map(keyOf)).toEqual(scan(at('a')).map(keyOf));
  });

  it("another file's call of a shared helper keeps this test's keys", () => {
    const helper = {
      'pkg/helpers/consumer.ts':
        'export async function consumer(body: string, { flags = [] as string[], timeoutMs = 60_000 } = {}) {\n  const started = Date.now();\n  const value = await spawn(body, flags, timeoutMs);\n  return { value, ms: Date.now() - started, note: `bound ${timeoutMs}` };\n}\n',
      'pkg/helpers/body.ts':
        'export function slowBody(gapMs: number) {\n  return new ReadableStream({\n    async pull(c) {\n      await new Promise((r) => setTimeout(r, gapMs));\n      c.enqueue(1);\n    },\n  });\n}\n',
    };
    const test = `${header}import { consumer } from './helpers/consumer.ts';\nimport { slowBody } from './helpers/body.ts';\nit('t', async () => {\n  const { ms } = await consumer('a');\n  expect(ms).toBeLessThan(5000);\n  await consume(slowBody(10));\n});\n`;
    const before = scan({ ...helper, 'pkg/a.test.ts': test });
    expect(before.map((f) => f.rule).sort()).toEqual(['reading', 'sleep']);
    const other = (call: string) => ({
      ...helper,
      'pkg/a.test.ts': test,
      'pkg/b.test.ts': `${header}import { consumer } from './helpers/consumer.ts';\nimport { slowBody } from './helpers/body.ts';\nit('u', async () => {\n  ${call};\n});\n`,
    });
    const keys = (tree: Tree) =>
      scan(tree)
        .filter((f) => f.file === 'pkg/a.test.ts' || f.file.startsWith('pkg/helpers'))
        .map(keyOf);
    expect(keys(other("await consumer('b', { flags: ['--x'], timeoutMs: 1 })"))).toEqual(
      before.map(keyOf),
    );
    expect(keys(other('await consume(slowBody(10))'))).toEqual(before.map(keyOf));
    // A caller passing the helper's own wait a new value is a new instance of it.
    expect(keys(other('await consume(slowBody(5000))'))).not.toEqual(before.map(keyOf));
  });

  it("raising a destructured parameter's default, or a named page callback's argument, is new", () => {
    const at = (gap: number) =>
      withBody(
        `  function slowBody({ gapMs = ${gap} } = {}) {\n    return new ReadableStream({\n      async pull(c) {\n        await new Promise((r) => setTimeout(r, gapMs));\n        c.enqueue(1);\n      },\n    });\n  }\n  await consume(slowBody());`,
      );
    expect(compare(scan(at(3000)), pinsOf(scan(at(30)))).join()).toMatch(/new sleep/);
    const named = (cap: number) => ({
      'pkg/a.spec.ts': `import { test } from '@playwright/test';\nasync function capped({ cap }: { cap: number }) {\n  await new Promise((r) => setTimeout(r, cap));\n}\ntest('t', async ({ page }) => {\n  await page.evaluate(capped, { cap: ${cap} });\n});\n`,
    });
    expect(compare(scan(named(5000)), pinsOf(scan(named(10)))).join()).toMatch(/new sleep/);
  });

  it('raising a cap passed into a page callback is new', () => {
    const at = (cap: number) => ({
      'pkg/a.spec.ts': `import { test } from '@playwright/test';\nconst CAP = ${cap};\ntest('t', async ({ page }) => {\n  await page.evaluate(async ({ cap }) => {\n    await new Promise((r) => setTimeout(r, cap));\n  }, { cap: CAP });\n});\n`,
    });
    expect(compare(scan(at(5000)), pinsOf(scan(at(100)))).join()).toMatch(/new sleep/);
  });

  it('a product constant in a bound is the code under test: changing it keeps the key', () => {
    const at = (limit: number) =>
      withBody(
        '  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(CEILING);',
        { 'pkg/src/limits.ts': `export const CEILING = ${limit};\n` },
        `import { CEILING } from './src/limits.ts';\n`,
      );
    expect(scan(at(200)).map(keyOf)).toEqual(scan(at(100)).map(keyOf));
    const ns = (limit: number) =>
      withBody(
        '  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(limits.LIMIT);',
        { 'pkg/src/limits.ts': `export const LIMIT = ${limit};\n` },
        `import * as limits from './src/limits.ts';\n`,
      );
    expect(scan(ns(200)).map(keyOf)).toEqual(scan(ns(100)).map(keyOf));
  });

  it('a hook or fixture callback is no title', () => {
    const tree = {
      'pkg/a.spec.ts': `import { test } from '@playwright/test';\ntest.describe('d', () => {\n  test.beforeEach(async () => {\n    await new Promise((r) => setTimeout(r, 300));\n  });\n});\n`,
    };
    expect(scan(tree).map((f) => f.test)).toEqual(['d']);
  });

  it('raising an unknown delay or widening a const outcome list is new', () => {
    const delay = (ms: number) =>
      withBody(
        `  const state = { delayMs: 0 };\n  state.delayMs = ${ms};\n  await new Promise((r) => setTimeout(r, state.delayMs));`,
      );
    expect(compare(scan(delay(3000)), pinsOf(scan(delay(300)))).join()).toMatch(/new sleep/);
    const list = (xs: string) =>
      withBody(
        `  const outcomes = [${xs}];\n  const x = await run();\n  expect(outcomes).toContain(x);`,
      );
    expect(scan(list("'a', 'b', 'c'")).map(keyOf)).not.toEqual(scan(list("'a', 'b'")).map(keyOf));
  });

  it('a refactor of a product helper the bound comes from keeps the key', () => {
    const at = (local: string) =>
      withBody(
        '  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(ceiling());',
        {
          'pkg/src/limits.ts': `export function ceiling() {\n  const ${local} = 100;\n  return ${local} * 2;\n}\n`,
        },
        `import { ceiling } from './src/limits.ts';\n`,
      );
    expect(scan(at('total')).map(keyOf)).toEqual(scan(at('sum')).map(keyOf));
  });

  it('a property of an object the file writes to is not a constant', () => {
    const written = withBody(
      '  const state = { delayMs: 0 };\n  state.delayMs = 300;\n  await new Promise((r) => setTimeout(r, state.delayMs));',
    );
    expect(scan(written).map((f) => f.text.replace(/ #\w+$/, ''))).toEqual([
      'await new Promise((r) => setTimeout(r, state.delayMs)) ⟨? ms⟩',
    ]);
    const reassigned = withBody(
      '  let opts = { wait: 5 };\n  opts = { wait: 400 };\n  await new Promise((r) => setTimeout(r, opts.wait));',
    );
    expect(rules(reassigned)).toEqual(['sleep']);
  });

  it('raising a delay or bound held in a const object or a bound helper is new', () => {
    const sleep = (ms: number) =>
      withBody(`  const D = { wait: ${ms} };\n  await new Promise((r) => setTimeout(r, D.wait));`);
    expect(compare(scan(sleep(900)), pinsOf(scan(sleep(300)))).join()).toMatch(/new sleep/);
    const read = (ms: number) =>
      withBody(
        `  const CFG = { limit: ${ms} };\n  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(CFG.limit);`,
      );
    expect(compare(scan(read(900)), pinsOf(scan(read(100)))).join()).toMatch(/new reading/);
    const helper = (ms: number) =>
      withBody(
        `  function bound() { return ${ms}; }\n  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(bound());`,
      );
    expect(compare(scan(helper(900)), pinsOf(scan(helper(100)))).join()).toMatch(/new reading/);
  });

  it('raising a pinned delay is a new violation', () => {
    const raised = withBody('  await new Promise((r) => setTimeout(r, 900));');
    expect(compare(scan(raised), pins).join()).toMatch(/new sleep/);
  });

  it("raising a helper's default delay changes every call site's key", () => {
    const at = (ms: number) =>
      withBody(
        '  await settle();',
        {
          'pkg/helpers/wait.ts': `export const settle = (ms = ${ms}) => new Promise((r) => setTimeout(r, ms));\n`,
        },
        `import { settle } from './helpers/wait.ts';\n`,
      );
    expect(compare(scan(at(900)), pinsOf(scan(at(250)))).join()).toMatch(/new sleep/);
  });

  it('reformatting keeps the key', () => {
    const reformatted = withBody(
      '  await new Promise(\n    (r) =>\n      setTimeout(r,   300),\n  );',
    );
    expect(compare(scan(reformatted), pins)).toEqual([]);
  });

  it('renaming or moving the file keeps the violation pinned, and the list must follow', () => {
    const moved = { 'pkg/moved/b.test.ts': PINNED['pkg/a.test.ts'] as string };
    expect(scan(moved).map(keyOf)).toEqual(scan(PINNED).map(keyOf));
    expect(compare(scan(moved), pins).join()).toMatch(/re-record/);
    expect(growth(pinsOf(scan(moved)), pins)).toEqual([]);
  });

  it('splitting a file keeps the keys', () => {
    const split = {
      'pkg/a.test.ts': CLEAN['pkg/a.test.ts'] as string,
      'pkg/b.test.ts': PINNED['pkg/a.test.ts'] as string,
    };
    expect(growth(pinsOf(scan(split)), pins)).toEqual([]);
  });

  it('a pin added by hand is growth against the base', () => {
    const bumped = withBody(
      '  await new Promise((r) => setTimeout(r, 300));\n  await new Promise((r) => setTimeout(r, 50));',
    );
    expect(compare(scan(bumped), pinsOf(scan(bumped)))).toEqual([]);
    expect(growth(pinsOf(scan(bumped)), pins)).toEqual([
      'sleep: reads back what it wrote ⟫ await new Promise((r) => setTimeout(r, 50)) ⟨50 ms⟩',
    ]);
  });

  it('editing a pinned retry loop, or the constant it counts to, makes a new key', () => {
    const loop = (n: number, body = 'await flaky();') =>
      withBody(
        `  const RETRIES = ${n};\n  for (let attempt = 0; attempt < RETRIES; attempt++) {\n    try {\n      ${body}\n      break;\n    } catch {}\n  }`,
      );
    const base = pinsOf(scan(loop(3)));
    expect(compare(scan(loop(3)), base)).toEqual([]);
    expect(compare(scan(loop(300)), base).join()).toMatch(/new retry/);
    expect(compare(scan(loop(3, 'await flaky(); await other();')), base).join()).toMatch(
      /new retry/,
    );
  });

  it('raising a named bound of a pinned reading makes a new key', () => {
    const at = (limit: number) =>
      withBody(
        `  const LIMIT = ${limit};\n  const start = Date.now();\n  await run();\n  expect(Date.now() - start).toBeLessThan(LIMIT);`,
      );
    expect(compare(scan(at(10000)), pinsOf(scan(at(100)))).join()).toMatch(/new reading/);
  });

  it("the base's own detectors run from git on this tree", async () => {
    const api = await baseApi(process.cwd(), 'HEAD');
    const tree = {
      ...withBody('  await new Promise((r) => setTimeout(r, 300));'),
      'playwright.config.ts': 'export default {\n  retries: 1,\n};\n',
    };
    const seen = api.measure(ROOT, Object.keys(tree), (p: string) => tree[p]).findings;
    expect(seen.map((f: Finding) => f.rule)).toEqual(['sleep', 'retry']);
  });

  it('a detector change cannot pin new code: the base detectors still see it', () => {
    const head = { measure, pinsOf, growth };
    const after = withBody(
      '  await new Promise((r) => setTimeout(r, 300));\n  await new Promise((r) => setTimeout(r, 50));',
    );
    const paths = Object.keys(after);
    expect(sinceBase(head, ROOT, paths, (p: string) => after[p], pins)).toEqual([
      'sleep: reads back what it wrote ⟫ await new Promise((r) => setTimeout(r, 50)) ⟨50 ms⟩',
    ]);
    expect(sinceBase(head, ROOT, Object.keys(PINNED), (p: string) => PINNED[p], pins)).toEqual([]);
  });

  it('renaming a pinned test makes it a changed test: its violation is new', () => {
    const renamed = {
      'pkg/a.test.ts': (PINNED['pkg/a.test.ts'] as string).replace(
        'reads back',
        'writes then reads',
      ),
    };
    expect(growth(pinsOf(scan(renamed)), pins)).toHaveLength(1);
  });
});

describe('wiring', () => {
  it('runs in the static stage of pr:check', () => {
    const tasks = TASKS as { name: string; stage: string }[];
    expect(tasks.find((t) => t.name === 'check:test-oracles')?.stage).toBe('static');
  });

  it("CI's job running it checks out the history its origin/main merge-base needs", () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    const jobs = ci.split(/\n(?= {2}[\w-]+:\n)/);
    const job = jobs.find((j) => /check:test-oracles|pr:check --stage static/.test(j));
    expect(job, 'no CI job runs check:test-oracles').toBeDefined();
    expect(job).toMatch(/fetch-depth: 0\b/);
  });
});
