import { test } from '@playwright/test';
import { MATRICES } from '../../packages/isolate-host/tests/streams-scenario.ts';
import { GOAL_ROWS, goalRow, goalTitle } from './streams-scenario.ts';

test.describe(GOAL_ROWS, () => {
  for (const p of MATRICES) test(goalTitle(p), goalRow(p));
});
