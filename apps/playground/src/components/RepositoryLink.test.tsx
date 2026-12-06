import { renderToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { RepositoryLink, resolveRepositoryUrl } from './RepositoryLink.tsx';

describe('RepositoryLink', () => {
  it('links to the configured repository', () => {
    const url = resolveRepositoryUrl('https://forge.example.test/org/rifty');
    const html = renderToString(() => RepositoryLink({ url }));
    expect(html).toContain('href="https://forge.example.test/org/rifty"');
    expect(html).toContain('aria-label="rifty on GitHub"');
  });

  it('renders no link when the deploy sets no repository', () => {
    expect(resolveRepositoryUrl(undefined)).toBeUndefined();
    expect(resolveRepositoryUrl('')).toBeUndefined();
    expect(renderToString(() => RepositoryLink({ url: undefined }))).toBe('');
  });

  it('refuses a value that is not an absolute http(s) repository URL', () => {
    for (const raw of ['github.com/org/rifty', 'ftp://x.test/org/rifty', 'https://x.test/']) {
      expect(() => resolveRepositoryUrl(raw), raw).toThrow(/VITE_RIFTY_REPOSITORY_URL/);
    }
  });
});
