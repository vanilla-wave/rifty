import { expect, test } from '@playwright/test';

test('b only', () => expect('b').toBe('b'));
