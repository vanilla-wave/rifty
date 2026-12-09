/**
 * A FileHandle left unclosed: when collected, its fd is closed with Node's two warnings (the deprecation once),
 * as Node 24.16.0 does. Both sides in a process of their own for `--expose-gc`.
 */
// The child process loads these; imported here so `vitest --changed` relates this test to them.
import '../../src/builtins/fs-filehandle';
import './unclosed-filehandle-program.mjs?raw';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const at = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const rows = (args: string[]): string[] =>
  JSON.parse(
    execFileSync(process.execPath, ['--expose-gc', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  );

it('a dropped FileHandle is closed at collection with Node’s warnings', { timeout: 60_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'unclosed-'));
  try {
    const node = rows([at('./unclosed-filehandle-node.mjs'), dir]);
    expect(node).toEqual([
      'dropped fd EBADF',
      'dropped fd EBADF',
      'kept fd number',
      'warning DeprecationWarning DEP0137 Closing a FileHandle object on garbage collection is deprecated. Please close FileHandle objects explicitly using FileHandle.prototype.close(). In the future, an error will be thrown if a file descriptor is closed during garbage collection.',
      'warning Warning undefined Closing file descriptor N on garbage collection',
      'warning Warning undefined Closing file descriptor N on garbage collection',
    ]);
    expect(rows(['--import', 'tsx', at('./unclosed-filehandle-rifty.mjs')])).toEqual(node);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
