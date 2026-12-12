/**
 * WPT `html/webappapis/structured-clone` (Node v24.16.0's vendored copy) and
 * `html/infrastructure/safe-passing-of-structured-data` (web-platform-tests 47d3fb2; Node vendors
 * none) through the shared harness: every subtest gives the guest live Node's result (ADR-0598).
 * Not run, listed: below.
 */
import { describe, expect, it } from 'vitest';
import { runCode } from '../src/index.ts';
import { coverageProblems, differences, runWpt } from './wpt-guest.ts';

const GAP = (name: string) =>
  `try { new ${name}(); } catch (e) { if (e.feature === 'isolate-host.${name}') console.log('gap'); }`;

/** Files run, with the subtests excluded from the comparison (each must still differ). */
const FILES: Readonly<Record<string, readonly string[]>> = {
  'html/webappapis/structured-clone/structured-clone.any.js': [
    // The battery reads a cloned Blob back through `new Response(blob).text()`: `Response` is an
    // isolate ceiling (ADR-0557 §5). The Blob clone itself: the matrix rows (`value/blob*`).
    'Blob basic',
    'Blob unpaired high surrogate (invalid utf-8)',
    'Blob unpaired low surrogate (invalid utf-8)',
    'Blob paired surrogates (invalid utf-8)',
    'Blob empty',
    'Blob NUL',
    // A `MessageChannel` port (an isolate ceiling) as the transferred value.
    'MessagePort',
  ],
  // Node fails all four (no COOP+COEP gate); the guest's two differ by the gap they meet first.
  'html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/no-coop-coep.https.any.js':
    [
      'SharedArrayBuffer over MessageChannel without COOP+COEP',
      'SharedArrayBuffer over BroadcastChannel without COOP+COEP',
    ],
  'html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/serialization-via-notifications-api.any.js':
    [],
};
/**
 * `.any.js` files not run, each with the guest code that prints `gap` while its reason holds: once
 * it no longer does, the entry is stale and the file must join `FILES`.
 */
const NOT_RUN: Readonly<Record<string, { readonly why: string; readonly gap: string }>> = {
  'html/infrastructure/safe-passing-of-structured-data/messagechannel.any.js': {
    why: 'every subtest clones through a `MessageChannel` (an isolate ceiling)',
    gap: GAP('MessageChannel'),
  },
  'html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/serialization-via-idb.any.js':
    {
      why: 'IndexedDB (absent in Node too; `/IndexedDB/support.js` not vendored)',
      gap: "if (typeof indexedDB === 'undefined') console.log('gap');",
    },
};

describe("WPT structured clone: the guest gives every subtest live Node's result", () => {
  for (const [test, excluded] of Object.entries(FILES)) {
    it(test, { timeout: 180_000 }, async () => {
      const { node, guest } = await runWpt(test);
      expect(node.harness, 'Node completes the file').toBe('OK');
      expect(node.subtests.length).toBeGreaterThan(0);
      expect(differences(node, guest, excluded)).toEqual([]);
    });
  }
});

it('every vendored structured-clone test file is run or listed as not run', () => {
  expect(coverageProblems('html/', Object.keys(FILES), Object.keys(NOT_RUN))).toEqual([]);
});

describe('WPT structured-clone files not run still have their reason', () => {
  for (const [test, { why, gap }] of Object.entries(NOT_RUN)) {
    it(`${test}: ${why}`, async () => {
      expect(await runCode(gap)).toEqual({ stdout: 'gap\n', stderr: '', exitCode: 0 });
    });
  }
});
