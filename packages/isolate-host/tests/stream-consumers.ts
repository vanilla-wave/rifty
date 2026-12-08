/**
 * Unit 8b of the node-streams goal (`docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md`):
 * regression rows for rifty's internal stream consumers and the non-stream objects Node's stream
 * functions meet, green on today's core, so the core swap (8c) cannot change one silently.
 *
 * Programs `g-*.cjs` in `fixtures/streams-scenario/` print `<row>: <sub> => <value>` lines (their
 * shared `row()` text: the fixtures README). Each host's test runs a program in rifty and in live
 * Node v24.16.0 and asserts:
 * - Node's whole outcome equals `CONSUMER_NODE` (Node's side is pinned too);
 * - rifty's whole outcome equals Node's, or the host's pin;
 * - the rows where the two differ are exactly the pin's `rows`, each with its owner — so a guard row
 *   (equal to Node today) cannot turn into a pin without a new owner line in review.
 * Hosts: `inproc` (`tools/node-parity-runner/cases/stream/consumer-guards.test.ts`, stdout only),
 * `isolate` (`streams-scenario.test.ts`), `workbench` (`tests/browser-unit/
 * streams-scenario-consumers.spec.ts`), `sdk` (`tests/no-coi/streams-scenario.spec.ts`).
 */
import fromWebOptions from '../../../tools/node-parity-runner/cases/stream/from-web-options.case.ts';
import { CONSUMER_NODE, CONSUMER_NODE_STDIN_IGNORE } from './stream-consumer-pins.ts';
import type { Program } from './streams-scenario.ts';

export type Host = 'inproc' | 'isolate' | 'workbench' | 'sdk';

export interface Consumer extends Program {
  /** The parity runner's kind for the in-process host (seeded process, cwd `/app`); none: not run there. */
  readonly kind: 'cjs' | 'http' | 'worker-env' | null;
  /** Physical Workers the program starts (the `worker-env` kind's count). */
  readonly workers?: number;
}
const consumer = (
  id: string,
  title: string,
  kind: Consumer['kind'] = 'cjs',
  more: Partial<Consumer> = {},
): Consumer => ({ id, title, kind, owners: [], ...more });

export const CONSUMERS: readonly Consumer[] = [
  consumer('g-child-stdio', 'child stdio, exec, execSync, inherit (C1–C4, C16–C20)'),
  consumer('g-child-release', 'a child’s pipes release the loop when they close (C19)'),
  consumer('g-worker-stdio', 'Worker stdio (C5)', 'worker-env', { workers: 4 }),
  consumer('g-gzip', 'zlib.Gzip with its own destroy() (C7)'),
  consumer('g-gzip-alone', 'a Gzip pipeline with nothing else holding the loop (C7)'),
  consumer('g-http', 'http req/res/sockets/ClientRequest, request body pump (C8–C11, C23)', 'http'),
  consumer('g-http-abort', 'addAbortSignal on the http objects (C8–C10)', 'http'),
  consumer('g-http-upgrade', 'upgrade sockets (C12)', 'http'),
  consumer('g-net-server', 'net.Server connection socket, net.Socket (C26, C27)', 'http'),
  consumer('g-process-stdio', 'process.stdout/stderr/stdin, readline (C13, C14, C16)'),
  consumer('g-process-stderr-pipeline', 'pipeline(src, process.stderr) (C13)'),
  consumer(
    'g-duplex-from-writable',
    'Duplex.from({ writable }) over process.stdout/stderr and fs.WriteStream (C13)',
  ),
  consumer('g-class-chain', 'classes over the core, crypto.Hash (C15, C24, C27)', 'http'),
  consumer('g-web-streams', 'WHATWG streams under Node stream functions (C25)'),
  // In-process it is the parity case itself (`test:parity`).
  consumer('g-from-web-options', 'parity case stream/from-web-options as a program (C25)', null, {
    source: fromWebOptions.code,
  }),
];

/** The parts of an outcome a host compares; the in-process host has stdout only, the SDK more fields. */
export interface RowsOutcome {
  readonly exitCode?: number | null;
  readonly stdout: string;
  readonly stderr?: string;
  readonly output?: string | null;
  /** The SDK's run report (`tests/no-coi/streams-scenario.spec.ts`). */
  readonly status?: string;
  readonly worker?: string;
  readonly effects?: unknown;
  readonly failure?: unknown;
}

/** A host's pin of a program: rifty's whole outcome, and the owner of each key that differs from Node. */
export interface ConsumerPin<O extends RowsOutcome = RowsOutcome> {
  readonly outcome: O;
  /** Key (`rowsOf`) → its owner: an item, a unit, or a finding filed by unit 8b. */
  readonly rows: Readonly<Record<string, string>>;
}

/** Text as keyed lines (`<key> => <value>`, or `<prefix>raw: <line>`); a repeated key gets ` #n`. */
function keyedLines(text: string, prefix: string, into: Map<string, string>): void {
  const order: string[] = [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop(); // the last line's own terminator
  for (const line of lines) {
    const at = line.indexOf(' => ');
    const base = at === -1 ? `${prefix}raw: ${line}` : `${prefix}${line.slice(0, at)}`;
    let key = base;
    for (let n = 2; into.has(key); n++) key = `${base} #${n}`;
    into.set(key, at === -1 ? '' : line.slice(at + 4));
    order.push(key);
  }
  into.set(`${prefix}order`, order.join(' | '));
}

/**
 * Every comparable part of an outcome as one key each: each stdout row and their order; each stderr
 * line and their order; each written file; the exit code; any other field (the SDK's run status,
 * worker, effects, failure) whole.
 */
export function rowsOf(o: RowsOutcome): Map<string, string> {
  const keys = new Map<string, string>();
  keyedLines(o.stdout, '', keys);
  for (const [field, value] of Object.entries(o as object)) {
    if (field === 'stdout') continue;
    if (field === 'stderr' && typeof value === 'string') keyedLines(value, 'stderr: ', keys);
    else if (field === 'output' && typeof value === 'string') {
      for (const line of value.split('\n').filter((l) => l !== '')) {
        const sp = line.indexOf(' ');
        keys.set(`output: ${line.slice(0, sp)}`, line.slice(sp + 1));
      }
    } else keys.set(field === 'exitCode' ? 'exit code' : field, JSON.stringify(value));
  }
  return keys;
}

/** The keys where `rifty` differs from `node` (a key on one side only included), sorted. */
export function differingRows(node: RowsOutcome, rifty: RowsOutcome): string[] {
  const a = rowsOf(node);
  const b = rowsOf(rifty);
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).sort();
}

/**
 * Node's side of a row whose `count <n>` depends on the machine (how much the kernel's socket buffers took);
 * the row checks the band itself. rifty's own count stays exact in its pin.
 */
export const maskCounts = <O extends RowsOutcome>(o: O): O => ({
  ...o,
  stdout: o.stdout.replace(/\bcount \d+/g, 'count ~'),
});

/** Node's pinned outcome of `id` for the host's stdin (`stream-consumer-pins.ts`). */
export const nodePin = (id: string, stdin: 'pipe' | 'ignore'): RowsOutcome | undefined =>
  (stdin === 'ignore' ? CONSUMER_NODE_STDIN_IGNORE[id] : undefined) ?? CONSUMER_NODE[id];
