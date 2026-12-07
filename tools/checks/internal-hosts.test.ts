import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DENIED, checkInternalHosts, repoPaths } from './internal-hosts.mjs';

// A stand-in label: the real denied ones must not appear in plaintext, tests included.
const LABEL = 'corp-internal';
const ROW = { length: LABEL.length, sha256: createHash('sha256').update(LABEL).digest('hex') };
const hit = (where: string, n: number) =>
  `${where}: ${n} × denied internal-host label (sha256 ${ROW.sha256.slice(0, 12)}…)`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'internal-hosts-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, bytes: string | Buffer) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), bytes);
};
const check = (paths: string[]) => checkInternalHosts(root, paths, [ROW]);

describe('a denied label in committed bytes', () => {
  it('is found in a lock URL, reverse-DNS name, e-mail and prose, any case', () => {
    put('a.json', `{\n  "resolved": "https://npm.${LABEL}.example/ms/-/ms-2.1.3.tgz"\n}\n`);
    put('b.md', `line one\nsee ru.${LABEL.toUpperCase()}.app and dev@${LABEL}.example\n`);
    put('c.txt', `the ${LABEL} mirror`);
    expect(check(['a.json', 'b.md', 'c.txt']).violations).toEqual([
      hit('a.json:2', 1),
      hit('b.md:2', 2),
      hit('c.txt:1', 1),
    ]);
  });

  it('is found inside .gz and .tgz, decompressed; a .gz that is not gzip is read raw', () => {
    put('r/report.json.gz', gzipSync(`{"terminalTail":"a\\nGET https://${LABEL}.example/x"}`));
    put('f.tgz', gzipSync(Buffer.concat([Buffer.alloc(512), Buffer.from(`host=${LABEL}\n`)])));
    put('odd.gz', `plain ${LABEL}`);
    expect(check(['r/report.json.gz', 'f.tgz', 'odd.gz']).violations).toEqual([
      hit('r/report.json.gz (decompressed):1', 1),
      hit('f.tgz (decompressed):1', 1),
      hit('odd.gz:1', 1),
    ]);
  });

  it('is found glued to a JSON escape letter or an ANSI colour code (recorded terminal output)', () => {
    put('t.json', `{"tail":"GET x\\n${LABEL}.example/a\\t${LABEL}\\r\\n\\\\n${LABEL}"}\n`);
    put('a.json', `{"tail":"\\u001b[31m${LABEL}.example\\u001b[0m"}\n`);
    put('raw.log', `\u001b[1;32m${LABEL}\u001b[0m\n`);
    expect(check(['t.json', 'a.json', 'raw.log']).violations).toEqual([
      hit('t.json:1', 3),
      hit('a.json:1', 1),
      hit('raw.log:1', 1),
    ]);
  });

  it('a placeholder, a longer label and a public registry pass (declared: glued labels unread)', () => {
    put(
      'ok.json',
      `"https://registry.npmjs.org/x" "https://redacted-mirror.test/x" "${LABEL}-x" "x${LABEL}"`,
    );
    expect(check(['ok.json'])).toEqual({ violations: [], scanned: 1 });
  });

  it('reads regular files only; a missing path or a symlink is skipped', () => {
    put('t.md', LABEL);
    symlinkSync(join(root, 't.md'), join(root, 'link.md'));
    expect(check(['gone.md', 'link.md'])).toEqual({ violations: [], scanned: 0 });
  });
});

// The whole-tree scan is not a row here: it is the static stage's `check:internal-hosts` (CI
// `lint-and-typecheck`, required by `CI gate` on every event; the same function over the same
// tracked paths). As a row it repeated that 24-44 s sync scan with no working timer.
describe('the repository tree', () => {
  it('the list holds digests only', () => {
    expect(DENIED.length).toBeGreaterThan(0);
    for (const row of DENIED) expect(row.sha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('the CLI scans tracked files only and never prints the label', () => {
    const cli = join(process.cwd(), 'tools/checks/internal-hosts.mjs');
    const row = spawnSync(process.execPath, [cli, '--row', LABEL.toUpperCase()], {
      encoding: 'utf8',
    });
    expect(row.stdout.trim()).toBe(`{ length: ${ROW.length}, sha256: '${ROW.sha256}' },`);

    execFileSync('git', ['init', '-q'], { cwd: root });
    put('docs/x.md', `npm.${LABEL}.example`);
    expect(repoPaths(root)).toEqual([]);
    execFileSync('git', ['add', '.'], { cwd: root });
    expect(repoPaths(root)).toEqual(['docs/x.md']);
    // The CLI's list is DENIED; the stand-in is not on it.
    const green = spawnSync(process.execPath, [cli], { cwd: root, encoding: 'utf8' });
    expect(green.status).toBe(0);
    expect(green.stdout).toMatch(/1 tracked file\(s\)/u);
  });
});
