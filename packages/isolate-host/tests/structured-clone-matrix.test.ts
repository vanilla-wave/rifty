/**
 * `structuredClone` + the `worker_threads` marks in the isolate guest (unit
 * `distribution/isolate-guest-structured-clone`): the generated matrix (`fixtures/structured-clone/matrix.cjs`:
 * value kinds × containers, transfer buffers × lists, argument errors, scenarios) as one program run by
 * live `node`, a sandbox `exec` and `runCode`. Each row (value, prototype, descriptors, identity, thrown
 * name/code/message, getter order) equals Node's, except the declared rows: pinned in
 * `structured-clone-pins.json` (the guest's record, which must still differ from Node's), each under a
 * reason below. Stability of Node's side: the probe (`reference/isolate-guest-structured-clone`, 20 plain
 * runs + 20 beside a busy loop).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeRun } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const matrix = require('./fixtures/structured-clone/matrix.cjs') as {
  cases(): { id: string }[];
  program(list: { id: string }[]): string;
};
const PINS = JSON.parse(readFileSync(join(here, 'structured-clone-pins.json'), 'utf8')) as Record<
  string,
  string
>;
const NAME = 'p.cjs';
const source = matrix.program(matrix.cases());

/**
 * The declared classes (ADR-0598 §5): a pinned row's id is in exactly one; each holds ≥1 pin, so a
 * class whose rows all equal Node is stale. Owner after the colon.
 */
const DECLARED: Readonly<Record<string, RegExp>> = {
  // V8 makes a second object over the same memory; JS cannot: ADR-0598, compat.
  'SharedArrayBuffer clone is the same object':
    /^(value\/(sharedarraybuffer|sharedarraybuffer-growable|ta-on-sab)\/|scenario\/sab-shared$)/,
  // No side-effect-free brand in JS: runtime-js `util-types.ts` (the same declared class).
  'Promise/iterator told by prototype':
    /^value\/(promise-like-object|promise-null-proto|iterator-like-object|map-iterator-null-proto)\//,
  // Node clones; a loud gap: ADR-0598, compat.
  'WebAssembly.Module / shared Memory': /^value\/(wasm-module|wasm-memory-shared)\//,
  // The guest's DOMException shape: `distribution/isolate-guest-domexception-node-shape`.
  'DOMException own message':
    /^(value\/domexception(-default|-custom|-props)?\/|scenario\/domexception-clone-stack-equals$)/,
  // The API is a guest gap; the pin is the gap, so a row whose API appears turns red: their gaps.
  'API absent in the guest':
    /^value\/(keyobject|blocklist|socketaddress|histogram|eventloop-histogram)\//,
  // rifty's `process` own keys: `runtime-js/process-own-keys-node-order`.
  'process own-key order': /^value\/process\//,
  // No namespace brand: `runtime-js/esm-namespace-brand`.
  'ES module namespace clones': /^scenario\/esm-namespace$/,
  // No fd hand-over inside one isolate: ADR-0598, compat.
  'FileHandle transfer gap': /^scenario\/filehandle-transfer$/,
};
const classOf = (id: string): string[] =>
  Object.keys(DECLARED).filter((name) => (DECLARED[name] as RegExp).test(id));

const parse = (stdout: string): Map<string, string> =>
  new Map(
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => {
        const [id, rec] = JSON.parse(line) as [string, unknown];
        return [id, JSON.stringify(rec)] as const;
      }),
  );

let node: Map<string, string>;
beforeAll(async () => {
  if (process.version !== 'v24.16.0')
    throw new Error(`oracle is Node v24.16.0, this is ${process.version}`);
  const dir = mkdtempSync(join(tmpdir(), 'structured-clone-'));
  try {
    writeFileSync(join(dir, NAME), source);
    const r = await nodeRun([NAME], { cwd: dir, env: {} });
    expect({ stderr: r.stderr, status: r.status }).toEqual({ stderr: '', status: 0 });
    node = parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface Row {
  error?: { kind?: string; ownKeys?: string };
}
/**
 * A thrown `DOMException`'s own keys: the guest's also hold `message` (declared class 'DOMException
 * own message'); masked where that is the only difference, the masked rows counted.
 */
function unmask(want: string, got: string | undefined): string | undefined {
  if (got === undefined) return got;
  const n = JSON.parse(want) as Row;
  const g = JSON.parse(got) as Row;
  if (n.error?.kind !== 'DOMException' || g.error?.kind !== 'DOMException') return got;
  if (g.error.ownKeys !== `${n.error.ownKeys},message`) return got;
  masked++;
  g.error.ownKeys = n.error.ownKeys;
  return JSON.stringify(g);
}
let masked = 0;

/** Rows not equal to Node's, but for the pinned ones (each must still differ, and equal its pin). */
function differences(guest: Map<string, string>): string[] {
  const out: string[] = [];
  masked = 0;
  for (const [id, want] of node) {
    const got = unmask(want, guest.get(id));
    const pin = PINS[id];
    if (pin === undefined) {
      if (got !== want) out.push(`${id}\n  node : ${want}\n  guest: ${got}`);
    } else if (pin === want) out.push(`${id}: pinned, but Node gives the pin`);
    else if (got !== pin) out.push(`${id}\n  pin  : ${pin}\n  guest: ${got}`);
  }
  for (const id of guest.keys()) if (!node.has(id)) out.push(`${id}: not a Node row`);
  if (masked === 0) out.push('DOMException own message: no thrown row masked (stale mask)');
  return out;
}

it('the matrix: every pin in exactly one declared class, every class pinned', () => {
  expect(node.size).toBe(matrix.cases().length);
  const counts: Record<string, number> = Object.fromEntries(
    Object.keys(DECLARED).map((c) => [c, 0]),
  );
  const unexplained: string[] = [];
  for (const id of Object.keys(PINS)) {
    const classes = classOf(id);
    if (!node.has(id) || classes.length !== 1) unexplained.push(id);
    else counts[classes[0] as string] = (counts[classes[0] as string] as number) + 1;
  }
  expect(unexplained).toEqual([]);
  expect(Object.entries(counts).filter(([, n]) => n === 0)).toEqual([]);
});

describe('structuredClone and the marks in the isolate guest equal Node v24.16.0', () => {
  it('as a sandbox exec', { timeout: 180_000 }, async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(NAME, source);
      const r = await sb.exec(NAME, { timeoutMs: 150_000, maxOutputBytes: 64 * 2 ** 20 });
      expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
      expect(differences(parse(r.stdout))).toEqual([]);
    } finally {
      await sb.destroy();
    }
  });
  it('as runCode', { timeout: 180_000 }, async () => {
    const r = await runCode(source, { timeoutMs: 150_000, maxOutputBytes: 64 * 2 ** 20 });
    expect({ stderr: r.stderr, exitCode: r.exitCode }).toEqual({ stderr: '', exitCode: 0 });
    expect(differences(parse(r.stdout))).toEqual([]);
  });
});
