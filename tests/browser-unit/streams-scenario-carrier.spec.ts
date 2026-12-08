import { test } from '@playwright/test';
import { CARRIER } from '../../packages/isolate-host/tests/streams-scenario.ts';
import { GOAL_ROWS, goalRow, goalTitle } from './streams-scenario.ts';

test.describe(GOAL_ROWS, () => {
  for (const p of CARRIER) test(goalTitle(p), goalRow(p));
});
