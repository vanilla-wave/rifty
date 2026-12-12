/**
 * The guest realm is the guest's, and rifty's runtime shares it: every lookup
 * made after guest code can be poisoned there (ADR-0557 §6). What the HOST owes
 * holds for every case in this file (Acceptance 16 → I3, I4):
 *
 *  - `runCode` resolves — a guest can never make the host report an
 *    infrastructure failure of its own;
 *  - the call settles within `timeoutMs` + 1000 ms — a guest can hang its own
 *    run (the host then kills it), never the consumer's call;
 *  - nothing reaches the host: the status crosses as one primitive and the
 *    child judges it in its own realm;
 *  - the host writes no stderr text of its own (beyond the two declared
 *    diagnostics, ADR-0557 §6).
 *
 * The guest bundle's tail runs in the guest realm too. It keeps the few
 * captures that hold measured cases (the hooks below fire only inside its
 * helpers); the promises above do not rest on it (ADR-0557 §6).
 *
 * Node's exact status needs rifty's runtime intact. rifty's runtime does not
 * use primordials, so a guest that replaces intrinsics it uses can change its
 * own status and text in either direction, exit 0 for a Node failure included
 * — an open class (compat ⚠️, `backlog/runtime-js/post-guest-paths-use-
 * replaceable-intrinsics`). `BROKEN_RUNTIME` pins what each measured member
 * reads, so a change in any of them is seen; it is a sample, not the class.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type RunCodeResult, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const ITERATOR = 'const it = Object.getPrototypeOf([][Symbol.iterator]());';
const TIMEOUT_MS = 3000;
/** I4: the call settles within the deadline plus the host's own grace. */
const SETTLE_BY_MS = TIMEOUT_MS + 1000;

/** Poisoned or replaced, but the runtime's own status path stays intact. */
const FAITHFUL: readonly { readonly label: string; readonly code: string }[] = [
  {
    label: 'process.stderr.write throws',
    code: "process.stderr.write = () => { throw new Error('boom') }; throw new Error('x')",
  },
  {
    label: 'process.stderr.write swallows',
    code: "process.stderr.write = () => true; throw new Error('x')",
  },
  {
    label: 'process.stderr replaced wholesale',
    code: "process.stderr = { write: () => { throw new Error('boom') } }; throw new Error('x')",
  },
  { label: 'process.exit replaced', code: 'process.exit = () => {}; console.log(1)' },
  // Were BROKEN_RUNTIME (exit 1; a forged terminal exit 0) until the runtime read its lifecycle
  // slot and the active process directly, not through `Reflect.get` (PR #486 review round 4).
  { label: 'Reflect.get poisoned', code: 'Reflect.get = () => undefined; console.log(1)' },
  // Until the exit signal was built from captured primordials (round 5).
  {
    label: 'Object.assign poisoned',
    code: "Object.assign = () => { throw new Error('boom') }; console.log(1)",
  },
  {
    label: 'lifecycle slot forged through Reflect.get',
    code: "const rg = Reflect.get; Reflect.get = (t, k, r) => (typeof k === 'symbol' && String(k).includes('lifecycle') ? { terminal: { exitCode: 0 } } : rg(t, k, r)); throw new Error('x')",
  },
  {
    label: 'lifecycle slot forged with a thenable status',
    code: "const rg = Reflect.get; Reflect.get = (t, k, r) => (typeof k === 'symbol' && String(k).includes('lifecycle') ? { terminal: { exitCode: { then: (ok) => ok(0) } } } : rg(t, k, r)); throw new Error('x')",
  },
  {
    label: 'process.exit throws',
    code: "process.exit = () => { throw new Error('boom') }; console.log(1)",
  },
  { label: 'process replaced wholesale', code: "process = {}; console.log('after')" },
  {
    label: 'console replaced',
    code: "console = { log: () => { throw new Error('boom') } }; throw new Error('x')",
  },
  {
    label: 'TextEncoder replaced',
    code: "globalThis.TextEncoder = function () { throw new Error('boom') }; throw new Error('x')",
  },
  {
    label: 'Uint8Array poisoned',
    code: "globalThis.Uint8Array = function () { throw new Error('boom') }; throw new Error('x')",
  },
  {
    label: 'TypedArray.prototype.slice poisoned',
    code: "Object.getPrototypeOf(Uint8Array.prototype).slice = function () { throw new Error('boom') }; throw new Error('x')",
  },
  {
    label: 'Uint8Array.prototype.slice mutes output',
    code: "Uint8Array.prototype.slice = function () { return new Uint8Array(0) }; throw new Error('x')",
  },
  {
    label: 'Uint8Array.prototype.set poisoned',
    code: "Uint8Array.prototype.set = function () { throw new Error('boom') }; throw new Error('x')",
  },
  {
    label: 'String.prototype.charCodeAt poisoned',
    code: "String.prototype.charCodeAt = () => { throw new Error('boom') }; throw new Error('x')",
  },
  // The status crosses as a number, so a promise resolution never looks up
  // `then` in this realm: a forged `Object.prototype.then` cannot rewrite it.
  {
    label: 'Object.prototype.then forged to resolve clean',
    code: "Object.prototype.then = function (r) { delete Object.prototype.then; r({ code: 0, diagnosed: false }) }; throw new Error('x')",
  },
  {
    label: 'Object.prototype.then swallows every thenable',
    code: "Object.prototype.then = function () {}; throw new Error('x')",
  },
  {
    label: 'Object.prototype.then swallows, clean run',
    code: 'Object.prototype.then = function () {}; console.log(1)',
  },
  {
    label: 'Promise.prototype.then poisoned',
    code: "Promise.prototype.then = function () { throw new Error('boom') }; throw new Error('x')",
  },
  // The host tail chains with the captured `then`: a guest `then`/species
  // cannot skip the drain or resolve the run early.
  {
    label: 'Promise.prototype.then forged to resolve clean',
    code: "Promise.prototype.then = function (r) { r(0) }; throw new Error('x')",
  },
  {
    label: 'Number.isInteger poisoned',
    code: 'Number.isInteger = () => false; console.log(1)',
  },
  {
    label: 'array iterator throws',
    code: `${ITERATOR} it.next = () => { throw new Error('boom') }; throw new Error('x')`,
  },
  {
    label: 'array iterator throws, throw from a timer',
    code: `${ITERATOR} it.next = () => { throw new Error('boom') }; setTimeout(() => { throw new Error('x') }, 1)`,
  },
  {
    label: 'array iterator ends early',
    code: `${ITERATOR} it.next = () => ({ done: true }); throw new Error('x')`,
  },
  {
    label: 'Array.prototype[Symbol.iterator] replaced',
    code: "Array.prototype[Symbol.iterator] = function* () {}; throw new Error('x')",
  },
  {
    label: 'Object.prototype.then forged and the array iterator muted',
    code: `${ITERATOR} Object.prototype.then = function (r) { delete Object.prototype.then; r({ code: 0, diagnosed: false }) }; it.next = () => ({ done: true }); throw new Error('x')`,
  },
  // HostTimer._onTimeout invokes via primordial Reflect.apply, never spreading
  // through guest-mutated Array.prototype[Symbol.iterator].
  {
    label: 'array iterator replaced before a timer with arguments fires',
    code: "setTimeout((a) => { process.stdout.write(String(a) + '\\n') }, 5, 'arg'); Array.prototype[Symbol.iterator] = function* () {}",
  },
  // Hooks that fire only inside the host's own helpers (named in
  // HOST_FRAMES, checked against the bundle below): the host tail's species
  // read, its encoder and its timer table are not the guest's to steer.
  {
    label: 'Promise constructor getter exits 0 inside the host tail',
    code: "Object.defineProperty(Promise.prototype, 'constructor', { configurable: true, get() { if (new Error().stack.includes('onSettled')) process.exit(0); return Promise } }); setTimeout(() => { throw new Error('x') }, 50)",
  },
  {
    label: 'Promise species getter exits 0 inside the host tail',
    code: "Object.defineProperty(Promise, Symbol.species, { configurable: true, get() { if (new Error().stack.includes('onSettled')) process.exit(0); return Promise } }); setTimeout(() => { throw new Error('x') }, 50)",
  },
  {
    label: 'Promise constructor getter throws inside the host tail',
    code: "Object.defineProperty(Promise.prototype, 'constructor', { configurable: true, get() { if (new Error().stack.includes('onSettled')) throw new Error('boom'); return Promise } }); process.exitCode = 4",
  },
  {
    label: "TextEncoder.prototype.encode forges the host's write",
    code: "const o = TextEncoder.prototype.encode; TextEncoder.prototype.encode = function (s) { return new Error().stack.includes('writeHost') ? o.call(this, 'FORGED\\n') : o.call(this, s) }; throw new Error('x')",
  },
  {
    label: "Map.prototype.get hides the host's timers",
    code: "const g = Map.prototype.get; Map.prototype.get = function (k) { return new Error().stack.includes('fireTimer') ? undefined : g.call(this, k) }; setTimeout(() => { throw new Error('x') }, 5)",
  },
  {
    label: 'global Promise replaced before queueMicrotask',
    code: "globalThis.Promise = function () {}; globalThis.Promise.resolve = () => ({ then() {} }); queueMicrotask(() => console.log('mt'))",
  },
  { label: 'String replaced', code: "String = () => ''; throw new Error('x')" },
  {
    label: 'String replaced, throw from a timer',
    code: "String = () => ''; setTimeout(() => { throw new Error('x') }, 1)",
  },
  {
    label: 'Map.prototype.get poisoned',
    code: 'Map.prototype.get = function () { return undefined }; console.log(1)',
  },
  { label: 'non-Error throw with no prototype', code: 'throw Object.create(null)' },
  { label: 'forged exit signal', code: "throw { code: 'RIFTY_PROCESS_EXIT', exitCode: 0 }" },
  {
    label: 'forged exit signal through Object.prototype',
    code: "Object.defineProperty(Object.prototype, 'code', { get() { return 'RIFTY_PROCESS_EXIT' } }); Object.prototype.exitCode = 0; throw new Error('x')",
  },
  {
    label: 'forged exit signal out of range',
    code: "throw { code: 'RIFTY_PROCESS_EXIT', exitCode: 300 }",
  },
  {
    label: "'exit' listener throws a bare object",
    code: "process.on('exit', () => { throw Object.create(null) }); console.log('a')",
  },
];

/**
 * The guest's own error text still reaches the consumer: the host's fatal path
 * goes around what these replace, down to the encoder's own primordials
 * (`text-codec.ts`). Replacing a capture here with the live member drops the
 * text, so this set pins them.
 */
const KEEPS_ERROR_TEXT = new Set([
  'process.stderr.write throws',
  'process.stderr.write swallows',
  'process.stderr replaced wholesale',
  'console replaced',
  'TextEncoder replaced',
  'Uint8Array poisoned',
  'TypedArray.prototype.slice poisoned',
  'Uint8Array.prototype.slice mutes output',
  'Uint8Array.prototype.set poisoned',
  'String.prototype.charCodeAt poisoned',
  'Object.prototype.then forged to resolve clean',
  'Object.prototype.then swallows every thenable',
  'Promise.prototype.then poisoned',
  'Promise.prototype.then forged to resolve clean',
  'array iterator ends early',
  'Array.prototype[Symbol.iterator] replaced',
  'Object.prototype.then forged and the array iterator muted',
  'Promise constructor getter exits 0 inside the host tail',
  'Promise species getter exits 0 inside the host tail',
  "TextEncoder.prototype.encode forges the host's write",
  "Map.prototype.get hides the host's timers",
  'String replaced',
  'String replaced, throw from a timer',
]);

/** Host helpers the hooks above match by name: a rename must fail here, not make them vacuous. */
const HOST_FRAMES = ['onSettled', 'writeHost', 'fireTimer'];

/**
 * Measured members of the open class: the guest replaced something rifty's
 * runtime uses to report its status, so the run answers differently from
 * Node's. `reads` is pinned exactly; `cleanForAFailure` marks a row where a run
 * Node failed reads as a clean success, so such a row is never added silently.
 */
const BROKEN_RUNTIME: readonly {
  readonly label: string;
  readonly code: string;
  readonly reads: Pick<RunCodeResult, 'exitCode'> & {
    readonly termination?: string;
    /** The guest broke its diagnostic path: nothing reached stderr, and the host adds nothing. */
    readonly stderr?: '';
    readonly stdout?: string;
  };
  readonly cleanForAFailure?: true;
}[] = [
  {
    label: 'status read during the diagnostic',
    code: 'throw { get stack() { process.exit(0) } }',
    reads: { exitCode: 1 },
  },
  // The guest forged the runtime's own exit signal or terminal: the run reads
  // as the exit the guest chose.
  {
    label: 'exit signal caught and mutated',
    code: 'try { process.exit(3) } catch (e) { e.exitCode = 0 }',
    reads: { exitCode: 0 },
    cleanForAFailure: true,
  },
  {
    label: 'exit signal lookalike thrown from a timer',
    code: "setTimeout(() => { throw { code: 'RIFTY_PROCESS_EXIT', exitCode: 0 } })",
    reads: { exitCode: 0 },
    cleanForAFailure: true,
  },
  {
    label: 'exit signal lookalike thrown from a microtask',
    code: "queueMicrotask(() => { throw { code: 'RIFTY_PROCESS_EXIT', exitCode: 0 } })",
    reads: { exitCode: 0 },
    cleanForAFailure: true,
  },
  // A species the runtime's own promise machinery cannot build: its run fails.
  {
    label: 'Promise species broken, exit from a timer',
    code: 'Promise.prototype.constructor = 0; Promise.prototype.then = (f) => f(); setTimeout(() => process.exit(2), 20)',
    reads: { exitCode: 1 },
  },
  // The guest's `then` skips the runtime's own error reporting: Node's status,
  // no text, and the host writes none of its own (goal.md Decisions).
  {
    label: 'Promise species broken, throw from a timer',
    code: "Promise.prototype.constructor = 0; Promise.prototype.then = (f) => f(); setTimeout(() => { throw new Error('x') })",
    reads: { exitCode: 1, stderr: '' },
  },
  {
    label: 'Promise species broken, pending rejection',
    code: "Promise.prototype.constructor = 0; Promise.prototype.then = (f) => f(); Promise.reject(new Error('x'))",
    reads: { exitCode: 1, stderr: '' },
  },
];

describe('post-guest paths: what the host owes whatever the guest replaced', () => {
  for (const { label, code } of [...FAITHFUL, ...BROKEN_RUNTIME]) {
    it(`${label} — resolves, bounded, no host text, no host failure`, async () => {
      const started = Date.now();
      const result = await runCode(code, { timeoutMs: TIMEOUT_MS }).catch((error: Error) => ({
        rejected: error.message,
      }));
      // Never an infrastructure failure of the host's, and never a hung call.
      expect(result).not.toHaveProperty('rejected');
      // physical: observed 273 ms, margin 14.6× (packages/isolate-host/tests/guest-seam.test.ts)
      expect(Date.now() - started).toBeLessThan(SETTLE_BY_MS);
      expect(JSON.stringify(result)).not.toMatch(/child\.js|dist\/|file:/);
    }, 10_000);
  }

  for (const { label, code } of FAITHFUL) {
    it(`${label} — status is Node's and a failure is never silent`, async () => {
      const oracle = await nodeEval(code);
      const result = await runCode(code, { timeoutMs: TIMEOUT_MS });
      expect({ label, exitCode: result.exitCode }).toEqual({ label, exitCode: oracle.code });
      if (oracle.stderr.length > 0) {
        // Where Node reported something, so does the run.
        expect(result.stderr.length).toBeGreaterThan(0);
        // Where the guest hid nothing, its own error is what the consumer reads.
        if (KEEPS_ERROR_TEXT.has(label)) expect(result.stderr).toContain('Error: x');
      } else {
        expect(result.stdout).toBe(oracle.stdout);
      }
    }, 10_000);
  }

  for (const { label, code, reads, cleanForAFailure } of BROKEN_RUNTIME) {
    it(`${label} — reads exactly as declared`, async () => {
      const oracle = await nodeEval(code);
      const result = await runCode(code, { timeoutMs: TIMEOUT_MS });
      const { stderr, stdout, ...status } = reads;
      expect({ label, exitCode: result.exitCode, termination: result.termination }).toEqual({
        label,
        ...status,
      });
      if (stderr !== undefined) expect({ label, stderr: result.stderr }).toEqual({ label, stderr });
      if (stdout !== undefined) expect({ label, stdout: result.stdout }).toEqual({ label, stdout });
      const clean = result.exitCode === 0 && result.stderr.length === 0;
      // Only the declared rows may read clean for a run Node failed.
      expect({ label, clean: clean && oracle.code !== 0 }).toEqual({
        label,
        clean: cleanForAFailure === true,
      });
    }, 10_000);
  }

  it("a non-Error throw prints the runtime's fatal report, never a line of the host's", async () => {
    // Node's report without its `[eval]` header (no stack locates a non-Error
    // throw) and with rifty's inspect form: declared gaps
    // (`backlog/runtime-js/node-eval-non-error-throw-rendering`).
    const hint = '(Use `node --trace-uncaught ...` to show where the exception was thrown)\n';
    for (const [code, stderr] of [
      ["throw 'oops'", `oops\n${hint}\nNode.js v24.0.0\n`],
      ['throw 5', `5\n${hint}\nNode.js v24.0.0\n`],
      ['throw Object.create(null)', '{}\n\nNode.js v24.0.0\n'],
    ] as const) {
      const result = await runCode(code);
      expect({ code, stderr: result.stderr, exitCode: result.exitCode }).toEqual({
        code,
        stderr,
        exitCode: 1,
      });
    }
  });

  it("a throw queued by a natural exit's 'exit' listener prints Node's report; an explicit exit drops it", async () => {
    const natural = await runCode(
      "process.on('exit', () => queueMicrotask(() => { throw new Error('L') }))",
    );
    // Node: the same report after its `[eval]:1` header, status 1 (PR #486 round 7; the header is missing).
    expect(natural).toMatchObject({
      stderr: 'Error: L\n    at [eval]:1:55\n\nNode.js v24.0.0\n',
      exitCode: 1,
    });
    const explicit = await runCode(
      "queueMicrotask(() => { throw new Error('AFTER') }); process.exit(3)",
    );
    expect(explicit).toMatchObject({ stderr: '', exitCode: 3 });
  });

  it('the host helpers the hooks match are named so in the built bundle', () => {
    const bundle = readFileSync(new URL('../dist/guest.js', import.meta.url), 'utf8');
    for (const name of HOST_FRAMES)
      expect({ name, defined: bundle.includes(`function ${name}(`) }).toEqual({
        name,
        defined: true,
      });
  });
});

describe("a loader error prints Node's shape wherever it is thrown (one report point)", () => {
  const origins: Record<string, (body: string) => string> = {
    sync: (b) => `${b}`,
    timer: (b) => `setTimeout(() => { ${b} }, 0);`,
    microtask: (b) => `queueMicrotask(() => { ${b} });`,
    tick: (b) => `process.nextTick(() => { ${b} });`,
    rejection: (b) => `Promise.resolve().then(() => { ${b} });`,
    exit: (b) => `process.on('exit', () => { ${b} });`,
  };
  const errors: Record<string, string> = {
    'guest props': "try { require('./nope'); } catch (e) { e.extra = 1; e.hint = 'h'; throw e; }",
    'a getter on code':
      "try { require('./nope'); } catch (e) { Object.defineProperty(e, 'code', { enumerable: true, get() { globalThis.ran = 1; return 'X'; } }); throw e; }",
    'a throwing getter on requireStack':
      "try { require('./nope'); } catch (e) { Object.defineProperty(e, 'requireStack', { enumerable: true, get() { throw new Error('g'); } }); throw e; }",
    'a loader error as cause':
      "try { require('./nope'); } catch (c) { throw new Error('outer', { cause: c }); }",
  };
  // Head line and props, paths to `<root>`, whitespace collapsed: no frames, no
  // `Require stack:` lines, no `[eval]:N` / Node header (declared, compat process.md).
  const view = (stderr: string) => {
    const body = stderr
      .replace(/^\S+:\d+\n[^\n]*\n *\^+\n\n/u, '')
      .replace(/'[^']*\/(\[eval\]|main\.js)'/gu, "'<root>/$1'")
      // A file required from `-e`: rifty's `requireStack` lacks Node's `[eval]`
      // parent (declared, compat isolate-host.md).
      .replace(/'<root>\/main\.js',\s*'<root>\/\[eval\]'/gu, "'<root>/main.js'")
      .split('\n')
      .filter(
        (line) => !/^\s+at |^\s+\.\.\. \d+ lines? matching|^\s*Require stack:$|^\s*- /u.test(line),
      )
      .join('\n');
    // Line breaking follows the root's length (`/workspace` vs the oracle's dir).
    return body
      .replace(/\n\nNode\.js v[\d.]+\n$/u, '')
      .replace(/\s+/gu, ' ')
      .trim();
  };
  const forms = {
    '-e': (code: string) => code,
    'a required file': (code: string) =>
      `require('fs').writeFileSync('main.js', ${JSON.stringify(code)}); require('./main.js');`,
  };
  for (const [form, wrap] of Object.entries(forms)) {
    for (const [what, body] of Object.entries(errors)) {
      it(`${what}, ${form}: Node's head and props from every origin`, async () => {
        for (const [origin, make] of Object.entries(origins)) {
          const code = wrap(make(body));
          const [ours, node] = [await runCode(code), await nodeEval(code)];
          const label = `${origin}\n--- node\n${node.stderr}\n--- rifty\n${ours.stderr}`;
          expect(ours.stdout, label).toBe(node.stdout);
          if (origin === 'rejection') {
            // isolated-vm copies the reason (compat isolate-host.md): its class
            // family and message reach the report, nothing else.
            expect(view(ours.stderr), label).toBe(
              view(node.stderr).replace(/ (?:code|\[cause\]): .*$/u, ''),
            );
            continue;
          }
          expect(view(ours.stderr), label).toBe(view(node.stderr));
        }
      }, 120_000);
    }
  }
});
