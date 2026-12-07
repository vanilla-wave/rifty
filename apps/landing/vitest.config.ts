import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Pure-logic unit tests for the explorer graph (BFS path routing, adjacency).
export default defineConfig({
  test: {
    name: 'landing',
    include: ['src/**/*.test.ts', 'tools/**/*.test.ts'],
    environment: 'node',
    // A macrotask turn before and after every row; the file's longest event-loop gap into the
    // test-ids artifact (the file says why).
    setupFiles: [fileURLToPath(new URL('../../tools/ci/vitest-loop-gap.ts', import.meta.url))],
  },
});
