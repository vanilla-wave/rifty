/**
 * ES module files in the isolate guest (ADR-0557): each row of
 * `esm-files-rows.ts` as `sandbox.exec(entry)` and as live `node <entry>` over the same files (a
 * temp dir printed as `/workspace`). An unpinned row is Node's projection; a pinned one states
 * Node's (checked live) and the guest's, with its owner.
 */
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { ESM_ROWS, type EsmRow, type Projection } from './esm-files-rows.ts';

interface Outcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly termination?: string;
  readonly out: Record<string, string>;
}

function nodeRun(row: EsmRow): Outcome {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'isolate-esm-files-')));
  try {
    for (const [rel, text] of Object.entries(row.files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const r = spawnSync(process.execPath, [row.entry], {
      cwd: dir,
      env: {},
      encoding: 'utf8',
      timeout: 60_000,
    });
    const at = (text: string): string =>
      text
        .split(dir)
        .join('/workspace')
        .replace(/^\(node:\d+\)/gm, '(node:<pid>)');
    const out: Record<string, string> = {};
    const walk = (rel: string): void => {
      for (const e of readdirSync(join(dir, 'out', rel), { withFileTypes: true })) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isDirectory()) walk(path);
        else out[path] = at(readFileSync(join(dir, 'out', path), 'utf8'));
      }
    };
    if (row.out) walk('');
    return { stdout: at(r.stdout), stderr: at(r.stderr), exitCode: r.status, out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function guestRun(row: EsmRow): Promise<Outcome> {
  const sb = await createSandbox();
  try {
    for (const [rel, text] of Object.entries(row.files)) await sb.writeFile(rel, text);
    const r = await sb.exec(row.entry, { timeoutMs: row.timeoutMs ?? 60_000 });
    const out: Record<string, string> = {};
    const walk = async (rel: string): Promise<void> => {
      for (const e of await sb.list(rel === '' ? 'out' : `out/${rel}`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.type === 'directory') await walk(path);
        else out[path] = new TextDecoder().decode(await sb.readFile(`out/${path}`));
      }
    };
    if (row.out) await walk('');
    return {
      stdout: r.stdout,
      stderr: r.stderr,
      exitCode: r.exitCode,
      ...(r.termination === undefined ? {} : { termination: r.termination }),
      out,
    };
  } finally {
    await sb.destroy();
  }
}

/** The report's first `Name: message` line (Node's source header before it skipped). */
const errorLine = (stderr: string): string | null =>
  stderr.split('\n').find((line) => /^[A-Za-z_$][\w$]*(?: \[[A-Z_]+\])?: /.test(line)) ?? null;

function project(row: EsmRow, o: Outcome): Projection {
  return {
    stdout: o.stdout,
    exitCode: o.exitCode,
    ...(row.compare === 'all' ? { stderr: o.stderr } : { errorLine: errorLine(o.stderr) }),
    ...(o.termination === undefined ? {} : { termination: o.termination }),
    ...(row.out ? { out: o.out } : {}),
  };
}

describe('ES module files in the isolate guest as node <entry>', () => {
  for (const row of ESM_ROWS) {
    const title = row.pin === undefined ? row.name : `${row.name} — pinned: ${row.pin.owner}`;
    it(title, { timeout: 120_000 }, async () => {
      const ran = nodeRun(row);
      const node = project(row, { ...ran, stdout: row.nodeDeclared?.(ran.stdout) ?? ran.stdout });
      const guest = project(row, await guestRun(row));
      if (row.pin === undefined) {
        expect(guest).toEqual(node);
        return;
      }
      expect(node, 'live Node vs the pin’s Node').toEqual(row.pin.node);
      const pinned = row.pin.guest;
      if (Array.isArray(pinned)) expect(pinned).toContainEqual(guest);
      else expect(guest).toEqual(pinned);
    });
  }
});
