import { expect, test } from '@playwright/test';

test.describe('a group', () => {
  test('first', () => expect(1).toBe(1));
  test('second', () => expect(2).toBe(2));
});
