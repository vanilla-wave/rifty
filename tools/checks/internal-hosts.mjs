#!/usr/bin/env node
/**
 * Committed bytes never name an internal host. The repo is public; a developer's network (npm
 * mirror, internal services) reaches it through recorded runs, locks, terminal output and prose —
 * `check:lockfile-registry` sees only lock addresses (ADR-0583).
 * Denied = a DNS label (e.g. an internal domain's second level) or another identifying token,
 * listed as the sha256 of its
 * lowercase text, never in plaintext: the list must not leak what it guards. A digest is no
 * secret (a guess confirms it); it keeps the name out of grep, search and review.
 * Scope: tracked paths (`git ls-files --cached`, staged included), regular files, working-tree
 * bytes; `.gz` / `.tgz` read decompressed. Token = maximal run of `[a-z0-9-]`, case-folded: the
 * label alone in a host, reverse-DNS name, e-mail or prose; also right after the JSON escapes
 * `\n` `\r` `\t` `\b` `\f`, or after a CSI sequence `ESC[` + digits/`;` + a letter (ESC raw or as
 * `\u001b`), as recorded terminal output has it. Not after other forms: textual `\x1b[` / `\033[` /
 * `\e[`, private CSI (`ESC[?25h`), colon-parameter SGR (`ESC[38:5:2m`), non-CSI escapes (`ESC(B`),
 * `\u000a` and other `\uXXXX` escapes.
 * Declared limits (not read): the label glued to other label chars (`x-label`), split by escapes
 * (`%2d`, `\u002d`), base64, UTF-16, inside nested or non-gzip compression (zip, a `.gz` inside a
 * tarball), gzip under another extension, path names, symlink targets, rendered as pixels; git
 * history and published tarballs (a tree check sees neither). Writers that leaked (npm, JSON
 * serializers, terminals) emit it plain.
 * Failures name path, line and digest prefix, never the token: CI logs are public too.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

/**
 * Denied labels: length + sha256 of the lowercase text (length only narrows the scan: hashing every
 * token of the tree costs ~10 s). Row for a new label: `node tools/checks/internal-hosts.mjs --row <label>`.
 * @type {{ length: number, sha256: string }[]}
 */
export const DENIED = [
  // An internal company domain's label; its npm mirror leaked via bench corpus locks (ADR-0583).
  { length: 11, sha256: '124ad587e9b1d39af0a6df148e7fe56c43469c7e386ec9b778c6d0e18e81b895' },
  // That mirror's URL query key: names the vendor; its values point at blobs in an internal store.
  { length: 9, sha256: '2917785281deb87e7b272467e7c1715eee64184386c7bd88382cee19d796a1b5' },
];

const digest = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex');

/**
 * @param {string} root
 * @param {string[]} paths repo-relative
 * @param {{ length: number, sha256: string }[]} [denied]
 * @returns {{ violations: string[], scanned: number }}
 */
export function checkInternalHosts(root, paths, denied = DENIED) {
  /** @type {string[]} */
  const violations = [];
  const digests = new Set(denied.map((row) => row.sha256));
  // A token of a denied length, not glued to other label chars. A JSON escape (`\n`, `\t`, …) or
  // a CSI `ESC[<digits;>letter` (ESC raw or `\u001b`) counts as a separator: recorded terminal output.
  const tokens = [...new Set(denied.map((row) => row.length))].flatMap((n) => [
    new RegExp(`(?<![a-z0-9-])([a-z0-9-]{${n}})(?![a-z0-9-])`, 'giu'),
    new RegExp(
      String.raw`(?:\\[nrtbf]|(?:\x1b|\\u001b)\[[0-9;]*[a-z])([a-z0-9-]{${n}})(?![a-z0-9-])`,
      'giu',
    ),
  ]);
  /** token → its digest if denied, else null; each distinct token hashed once per run */
  const seen = new Map();
  let scanned = 0;
  for (const path of paths) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    let bytes = readFileSync(join(root, path));
    let label = path;
    if (/\.t?gz$/u.test(path)) {
      try {
        bytes = gunzipSync(bytes);
        label = `${path} (decompressed)`;
      } catch {
        // Not gzip despite the name: read as is.
      }
    }
    scanned += 1;
    const text = bytes.toString('latin1');
    /** digest → [count, first line] */
    const hits = new Map();
    for (const token of tokens)
      for (const match of text.matchAll(token)) {
        const lower = (match[1] ?? '').toLowerCase();
        let hit = seen.get(lower);
        if (hit === undefined) {
          hit = digests.has(digest(lower)) ? digest(lower) : null;
          seen.set(lower, hit);
        }
        if (!hit) continue;
        const entry = hits.get(hit) ?? [0, text.slice(0, match.index).split('\n').length];
        entry[0] += 1;
        hits.set(hit, entry);
      }
    for (const [sha, [count, line]] of hits)
      violations.push(
        `${label}:${line}: ${count} × denied internal-host label (sha256 ${sha.slice(0, 12)}…)`,
      );
  }
  return { violations, scanned };
}

/** Tracked paths (staged included): the same answer locally and in CI. */
export function repoPaths(root = process.cwd()) {
  return execFileSync('git', ['ls-files', '-z', '--cached'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--row') {
    const label = String(process.argv[3] ?? '').toLowerCase();
    console.log(`{ length: ${label.length}, sha256: '${digest(label)}' },`);
    process.exit(0);
  }
  const root = process.cwd();
  const { violations, scanned } = checkInternalHosts(root, repoPaths(root));
  if (violations.length) {
    console.error(
      `✗ internal-hosts: ${violations.length} occurrence(s) in ${scanned} tracked file(s)`,
    );
    for (const v of violations) console.error(`  ${v}`);
    console.error(
      '  Replace the host (registry: https://registry.npmjs.org; evidence: a .test placeholder, ADR-0583).',
    );
    process.exit(1);
  }
  console.log(`✓ internal-hosts: ${scanned} tracked file(s), ${DENIED.length} denied label(s)`);
}
