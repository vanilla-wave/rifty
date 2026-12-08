import { test } from '@playwright/test';
import { CONSUMERS } from '../../packages/isolate-host/tests/stream-consumers.ts';
import { CONSUMER_ROWS, consumerRow } from './streams-scenario.ts';

test.describe(CONSUMER_ROWS, () => {
  for (const p of CONSUMERS) test(`${p.id} ${p.title}`, consumerRow(p));
});
