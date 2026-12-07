import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { GATING_EVENTS } from './model.mjs';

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

  it("flake-sentry.yml wakes on every gating event's red run (a queue red reaches it), and the nightly's", () => {
    const wf = readFileSync(join(tools, '..', '.github/workflows/flake-sentry.yml'), 'utf8');
    const named = [...wf.matchAll(/github\.event\.workflow_run\.event == '([a-z_]+)'/g)].map(
      (m) => m[1],
    );
    // + `schedule`: a scheduled `nightly` run (flake-incidents §Nightly reds), never gating
    expect(new Set(named)).toEqual(new Set([...GATING_EVENTS, 'schedule']));
  });

  it('a push to main wakes it green too: the one trigger whose token may save the snapshot', () => {
    const wf = readFileSync(join(tools, '..', '.github/workflows/flake-sentry.yml'), 'utf8');
    const cond = wf.slice(wf.indexOf('    if: >-'), wf.indexOf('    concurrency:'));
    // its own alternative, outside the not-green guard; only main (another branch's push is a PR's)
    const own =
      "\n      (github.event.workflow_run.event == 'push' && github.event.workflow_run.head_branch == 'main') ||\n";
    expect(cond).toContain(own);
    expect(cond.indexOf(own)).toBeLessThan(cond.indexOf("conclusion != 'success'"));
    expect(wf).toContain('uses: actions/cache/save@v4\n        if: always()');
  });
});
