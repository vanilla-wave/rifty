import { NotImplementedError } from '@riftydev/io';
import { hasURLScheme } from '../internal/url-scheme.ts';

/**
 * Node keys ES modules by URL: `./m.mjs?a` and `./m.mjs#b` are other instances of `m.mjs`.
 * rifty keys them by file path, so a query or hash in a relative, absolute or `file:` import
 * specifier is this gap, never a silently shared instance. `require` reads it as a file name, as Node.
 */
export function refuseUrlInstance(specifier: string, esm: boolean): void {
  if (!esm || (!specifier.includes('?') && !specifier.includes('#'))) return;
  const path =
    specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/');
  if (!path && !hasURLScheme(specifier, 'file')) return;
  throw new NotImplementedError(
    'module-loader.url-instance',
    `${specifier}: a query or hash names another instance of the module in Node; rifty keys modules by file path`,
  );
}
