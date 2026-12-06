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

  it('a time without a zone is refused (it would parse in the local zone): exit 3', () => {
    const r = spawnSync(
      process.execPath,
      [cli, '--from', '2026-12-01T10:00', '--cache', mkdtempSync(join(tmpdir(), 'ci-cli-'))],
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
    expect(r.stderr).toMatch(/no time zone: 2026-12-01T10:00/);
    expect(r.status).toBe(3);
  });

  it('missing GitHub env is a tool failure: exit 3, not 2 (= incomplete data)', () => {
    const r = spawnSync(process.execPath, [cli], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    expect(r.stderr).toMatch(/needs GITHUB_API_URL, GITHUB_REPOSITORY/);
    expect(r.status).toBe(3);
  });
});
