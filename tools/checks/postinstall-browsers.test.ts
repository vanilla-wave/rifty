import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { browserPlan } from './postinstall-browsers.mjs';

describe('root postinstall browser plan', () => {
  it('downloads nothing when Playwright is told to skip', () => {
    expect(browserPlan({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1', CI: 'true' })).toBeNull();
    expect(browserPlan({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: 'true' })).toBeNull();
  });

  it('reads a false skip switch as unset, like Playwright', () => {
    for (const off of ['', '0', 'false']) {
      expect(browserPlan({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: off, CI: 'true' })).toEqual({
        browsers: ['chromium'],
        strict: true,
      });
    }
  });

  it('installs only chromium in CI and fails the install on a failed download', () => {
    expect(browserPlan({ CI: 'true' })).toEqual({ browsers: ['chromium'], strict: true });
  });

  it('keeps every engine locally and lets the install go on', () => {
    for (const env of [{}, { CI: 'false' }, { CI: '0' }]) {
      expect(browserPlan(env)).toEqual({
        browsers: ['chromium', 'firefox', 'webkit'],
        strict: false,
      });
    }
  });
});
