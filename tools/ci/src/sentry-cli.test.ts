import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const tools = fileURLToPath(new URL('../../', import.meta.url));

describe('ci:sentry runs where the workflow runs it', () => {
  it('loads with node built-ins only (flake-sentry.yml installs no dependencies)', () => {
    const root = mkdtempSync(join(tmpdir(), 'ci-sentry-'));
    for (const dir of ['ci/src', 'checks'])
      cpSync(join(tools, dir), join(root, 'tools', dir), {
        recursive: true,
        filter: (p) => !p.includes('node_modules'),
      });
    const r = spawnSync(process.execPath, [join(root, 'tools/ci/src/sentry-cli.mjs')], {
      cwd: root,
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    expect(r.stderr).toContain('ci:sentry needs --run <id>');
    expect(r.status).toBe(3);
  });
});
