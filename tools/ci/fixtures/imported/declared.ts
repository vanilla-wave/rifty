import { expect, test } from '@playwright/test';

// Declared here, loaded by d.spec.ts (as playwright.prod.config.ts loads ../e2e specs).
test('declared in an imported file', () => expect(true).toBe(true));
