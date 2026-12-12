import { isDeepStrictEqual } from 'node:util';
import { diff, normalise } from './diff.ts';
import { runInNode } from './run-in-node.ts';
import { runInRifty } from './run-in-rifty.ts';
import type { CaseRun, ParityCase } from './types.ts';

const globals = [
  'Uint8Array',
  'DataView',
  'ArrayBuffer',
  'Promise',
  'JSON',
  'console',
  'process',
  'Buffer',
] as const;

// Check the runner between cases, after harness cleanup. A first leaking case can
// mask every subsequent one (same-realm children install the nextTick patch once).
function sharedIntrinsics() {
  const descriptor = Object.getOwnPropertyDescriptor;
  // A descriptor bag's own Symbol.toStringTag breaks deep equality even on a clean realm.
  const members = (obj: object) =>
    new Map(Reflect.ownKeys(obj).map((k) => [k, descriptor(obj, k)]));
  return {
    globals: globals.map((key) => descriptor(globalThis, key)),
    typedArray: members(Object.getPrototypeOf(Uint8Array.prototype)),
    uint8: members(Uint8Array.prototype),
    promise: members(Promise.prototype),
    regexp: members(RegExp.prototype),
    string: members(String.prototype),
    json: members(JSON),
    defineProperty: descriptor(Object, 'defineProperty'),
    console: ['log', 'info', 'debug', 'warn', 'error'].map((key) => descriptor(console, key)),
  };
}

export async function runCase(file: string, testCase: ParityCase): Promise<CaseRun> {
  // Node's Buffer and process setters change the value behind an unchanged descriptor.
  const identities = globals.map((key) => globalThis[key]);
  const before = sharedIntrinsics();
  const result = await compare(file, testCase);
  const changed = globals.find((key, index) => globalThis[key] !== identities[index]);
  if (changed || !isDeepStrictEqual(before, sharedIntrinsics())) {
    const detail = result.error ?? result.diff;
    throw new Error(
      `${file} leaked ${changed ?? 'a shared intrinsic'}. Check patchesSharedRealm.${detail ? `\n${detail}` : ''}`,
    );
  }
  return result;
}

// A failed oracle can settle while rifty still owns the console. Both runs must release
// their resources before checking the realm or starting the next case.
async function runConcurrent(testCase: ParityCase): Promise<[string, string]> {
  const [node, rifty] = await Promise.allSettled([runInNode(testCase), runInRifty(testCase)]);
  if (node.status === 'rejected' && rifty.status === 'rejected') {
    throw new AggregateError(
      [node.reason, rifty.reason],
      `Node: ${node.reason}\nrifty: ${rifty.reason}`,
    );
  }
  if (node.status === 'rejected') throw node.reason;
  if (rifty.status === 'rejected') throw rifty.reason;
  return [node.value, rifty.value];
}

async function compare(file: string, testCase: ParityCase): Promise<CaseRun> {
  try {
    // These modes temporarily install an isolated rifty NodeProcess on the
    // shared harness global (or patch its intrinsics: `patchesSharedRealm`).
    // Run the native oracle first so it can never observe the replacement
    // while selecting/spawning or reading the real Node process.
    const installsProcess =
      testCase.patchesSharedRealm === true ||
      testCase.kind === 'exec-sync' ||
      testCase.kind === 'worker-env' ||
      testCase.kind === 'child-worker' ||
      testCase.kind === 'tty-resize' ||
      testCase.kind === 'node-cli-eval' ||
      testCase.stdin !== undefined;
    const [nodeOut, riftyOut] = installsProcess
      ? [await runInNode(testCase), await runInRifty(testCase)]
      : await runConcurrent(testCase);
    const a = normalise(testCase.nodeDeclared?.(nodeOut) ?? nodeOut);
    const b = normalise(riftyOut);
    let match = a === b;
    if (match && testCase.expected !== undefined) {
      if (testCase.expected instanceof RegExp) match = testCase.expected.test(a);
      else match = a === normalise(testCase.expected);
    }
    return {
      file,
      nodeStdout: a,
      riftyStdout: b,
      match,
      diff: match ? undefined : diff(a, b),
    };
  } catch (e) {
    return {
      file,
      nodeStdout: '',
      riftyStdout: '',
      match: false,
      error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    };
  }
}
