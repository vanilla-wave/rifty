import { describe, expect, it } from 'vitest';
import { validateActivationState } from './toolchain-input.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const state = (extra: object) => ({
  cwd: '/p',
  bindings: [],
  vfsBackend: 'memory',
  files: [{ path: '/p/a/f', data: enc('F') }],
  directories: ['/p', '/p/a'],
  ...extra,
});

// A restore makes each link over whatever is at its path (rm -rf, then symlink): a link at or above
// an entry of the image would erase it, a second link at one path replace the first, unnoticed.
describe('activation state: a link names one entry, with nothing under it', () => {
  it('accepts links beside the image entries', () => {
    expect(
      validateActivationState(state({ links: [{ path: '/p/l', target: 'a/f' }] }), 's').links,
    ).toEqual([{ path: '/p/l', target: 'a/f' }]);
  });

  it.each([
    [
      'a duplicate link',
      {
        links: [
          { path: '/p/l', target: 'a' },
          { path: '/p/l', target: 'b' },
        ],
      },
    ],
    ['a link at a file', { links: [{ path: '/p/a/f', target: 'x' }] }],
    ['a link at a directory', { links: [{ path: '/p/a', target: 'x' }] }],
    ['a link above a file', { links: [{ path: '/p/a', target: 'x' }], directories: ['/p'] }],
    [
      'a link under a link',
      {
        links: [
          { path: '/p/l', target: 'a' },
          { path: '/p/l/m', target: 'f' },
        ],
      },
    ],
    ['a mode under a link', { links: [{ path: '/p/l', target: 'a' }], modes: { '/p/l/f': 0o600 } }],
    ['a mode at a link', { links: [{ path: '/p/l', target: 'a/f' }], modes: { '/p/l': 0o600 } }],
  ])('refuses %s', (_name, extra) => {
    expect(() => validateActivationState(state(extra), 's')).toThrow(TypeError);
  });
});
