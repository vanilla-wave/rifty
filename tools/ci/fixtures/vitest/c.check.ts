import { expect, it } from 'vitest';

// A sync body: the event-loop gap the report records (run-vitest-shard.test.ts).
it('c', () => {
  const end = performance.now() + 500;
  while (performance.now() < end);
  expect(true).toBe(true);
});
