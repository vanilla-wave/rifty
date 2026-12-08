// flake-sentry.yml's prune-cache step, run as shipped (bash, from the workflow's text) against a
// `gh` standing in for the GitHub API (the external boundary): a 5xx leaves snapshots to the
// next prune, any other failure fails the job, and nothing newer than this run is deleted.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const wf = readFileSync(
  fileURLToPath(new URL('../../../.github/workflows/flake-sentry.yml', import.meta.url)),
  'utf8',
);

/** The prune-cache job's `run: |` block, dedented. */
function pruneScript(): string {
  const job = wf.slice(wf.indexOf('\n  prune-cache:\n'));
  const lines = job.split('\n');
  const at = lines.findIndex((l) => /^\s+run: \|$/.test(l));
  const indent = (lines[at] ?? '').search(/\S/);
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && l.length - l.trimStart().length <= indent) break;
    body.push(l.slice(indent + 2));
  }
  return body.join('\n');
}

type Reply = { code: number; stdout?: string; stderr?: string };
const ok = (stdout = ''): Reply => ({ code: 0, stdout });
const http = (status: number, message: string): Reply => ({
  code: 1,
  stdout: `{\n  "message": "${message}"\n}`,
  stderr: `gh: ${message} (HTTP ${status})`,
});

const RUN = 500;
/** Runs the step; `list` answers the listing, `del[id]` each delete (default 204). */
function prune(list: Reply, del: Record<string, Reply> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sentry-prune-'));
  const log = join(dir, 'calls.log');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ list, del }));
  const gh = join(dir, 'gh');
  writeFileSync(
    gh,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');
const { list, del } = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'replies.json'))}, 'utf8'));
const r = args.includes('DELETE') ? del[args.at(-1).split('/').at(-1)] ?? { code: 0 } : list;
if (r.stdout) process.stdout.write(r.stdout + '\\n');
if (r.stderr) process.stderr.write(r.stderr + '\\n');
process.exit(r.code);
`,
  );
  chmodSync(gh, 0o755);
  const r = spawnSync('bash', ['-e', '-c', pruneScript()], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_REF: 'refs/heads/main',
      RUN_ID: String(RUN),
    },
    encoding: 'utf8',
  });
  let calls: string[] = [];
  try {
    calls = readFileSync(log, 'utf8').trim().split('\n');
  } catch {
    calls = [];
  }
  const deleted = calls
    .filter((c) => c.includes('DELETE'))
    .map((c) => c.split('/').at(-1) as string);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, deleted };
}

const snapshots = ok(
  [
    '11 flake-sentry-300',
    '12 flake-sentry-400',
    `13 flake-sentry-${RUN}`,
    '14 flake-sentry-600',
  ].join('\n'),
);

describe('flake-sentry prune-cache: an API failure never drops a snapshot it should keep', () => {
  it('deletes only the snapshots older than this run, once this run saved one', () => {
    const r = prune(snapshots);
    expect(r.status).toBe(0);
    expect(r.deleted).toEqual(['11', '12']);
  });

  it('a 5xx on one delete: warned, left to the next prune, the others still deleted', () => {
    const r = prune(snapshots, { '11': http(502, 'Server Error') });
    expect(r.status).toBe(0);
    expect(r.deleted).toEqual(['11', '12']);
    expect(r.out).toContain(
      '::warning::cache 11 left to the next prune: gh: Server Error (HTTP 502)',
    );
  });

  it('a 5xx on the listing: warned, nothing deleted, the job green', () => {
    const r = prune(http(503, 'Service Unavailable'));
    expect(r.status).toBe(0);
    expect(r.deleted).toEqual([]);
    expect(r.out).toContain('::warning::listing failed: every snapshot left to the next prune');
  });

  it('a 404 on a delete is a racing prune: no warning, green', () => {
    const r = prune(snapshots, { '12': http(404, 'Not Found') });
    expect(r.status).toBe(0);
    expect(r.out).toContain('cache 12 already gone');
    expect(r.out).not.toContain('::warning::');
  });

  it('any other failure fails the job loud (a lost permission is no transient)', () => {
    const del = prune(snapshots, { '11': http(403, 'Resource not accessible by integration') });
    expect(del.status).toBe(1);
    expect(del.out).toContain('HTTP 403');
    expect(del.deleted).toEqual(['11']); // stopped at the first loud failure
    const list = prune(http(401, 'Bad credentials'));
    expect(list.status).toBe(1);
    expect(list.out).toContain('HTTP 401');
  });

  it('no snapshot saved by this run (a cache write denied): nothing pruned', () => {
    const r = prune(ok(['11 flake-sentry-300', '12 flake-sentry-400'].join('\n')));
    expect(r.status).toBe(0);
    expect(r.deleted).toEqual([]);
    expect(r.out).toContain(`no snapshot saved by run ${RUN}: nothing pruned`);
  });
});
