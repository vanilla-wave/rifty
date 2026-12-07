import { describe, expect, it } from 'vitest';
import { STDERR_SEPARATOR, withStderr } from './types.ts';

describe('withStderr', () => {
  it('is stdout alone unless the case asks for stderr', () => {
    expect(withStderr({ code: '' }, 'out\n', 'err\n')).toBe('out\n');
  });

  it('appends stderr after the separator', () => {
    expect(withStderr({ code: '', stderr: true }, 'out\n', 'err\n')).toBe(
      `out\n${STDERR_SEPARATOR}err\n`,
    );
  });

  it('refuses a run that has no stderr of its own', () => {
    expect(() => withStderr({ code: '', stderr: true }, 'out\n', undefined)).toThrow(
      /seeded process/,
    );
  });
});
