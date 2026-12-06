import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));

describe('ci:report exit codes', () => {
  it('a tool failure (here a bad flag) exits 3, never 1 (= an invariant red)', () => {
    const r = spawnSync(
      process.execPath,
      [cli, '--slots', 'abc', '--cache', mkdtempSync(join(tmpdir(), 'ci-cli-'))],
      {
        env: {
          PATH: process.env.PATH,
          GITHUB_API_URL: 'http://127.0.0.1:9',
          GITHUB_REPOSITORY: 'o/r',
          GH_TOKEN: 't',
        },
        encoding: 'utf8',
      },
    );
    expect(r.stderr).toMatch(/--slots needs a positive integer/);
    expect(r.status).toBe(3);
  });
});
