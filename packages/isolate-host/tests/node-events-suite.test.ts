/**
 * Unit E carrier, isolate host (backlog runtime-js/events-static-surface, ADR-0580): Node v24.16.0's
 * own `test-event-emitter-*`, `test-events-*`, `test-event-capture-rejections`,
 * `test-eventemitter-asyncresource` each run by its own sandbox (`exec`) over the suite's files and
 * by live Node; the outcome equals Node's (stderr of the `--no-warnings` files declared).
 */
import { describe, expect, it } from 'vitest';
import {
  DECLARED,
  NOT_RUN,
  RUN,
  STDERR_DECLARED,
  SUITE_DIR,
  TEST_FILES,
  inNodeSuite,
  masked,
  suiteFiles,
} from './node-events-suite.ts';
import { inSandboxWritten } from './package-closure.ts';

describe("Node's own events tests: the isolate gives live Node's outcome", () => {
  const files = suiteFiles();
  for (const file of RUN) {
    it(file, { timeout: 180_000 }, async () => {
      const node = masked(inNodeSuite(file), file, SUITE_DIR);
      expect(node.exitCode, `Node passes ${file}`).toBe(0);
      const r = await inSandboxWritten(files, `parallel/${file}`, () => false);
      const declared = DECLARED.isolate[file];
      if (declared !== undefined) {
        // Not Node's for a reason outside node:events (`declared.owner`): pinned while it holds.
        expect(r.exitCode, declared.owner).toBe(1);
        expect(r.stderr, declared.owner).toContain(declared.stderr);
        return;
      }
      expect(masked(r, file, '/workspace/')).toEqual(node);
    });
  }
});

it('every vendored test file is run or listed with its reason', () => {
  expect(TEST_FILES.length).toBe(36);
  expect(TEST_FILES.filter((f) => !RUN.includes(f))).toEqual(Object.keys(NOT_RUN).sort());
  for (const f of Object.keys(STDERR_DECLARED)) expect(RUN).toContain(f);
});
