#!/usr/bin/env node
/**
 * Committed lockfiles pin package addresses only on the public npm registry. A lock generated
 * behind a mirror replays nowhere else and leaks the mirror host (PR #266, #430, #443).
 * Threat model: locks written by package managers, not a hand-crafted bypass — a further
 * "hand-written form no manager writes passes" finding is one more declared limit below.
 * Runs in `pnpm pr:check` (not a SOURCE_LANE: docs-only trees keep it) and CI
 * static stage (`lint-and-typecheck`, `static-queue` on a candidate: every event, docs-only PRs
 * too; PR #443 leaked under docs/).
 * Scope: tracked paths only (`git ls-files --cached`, staged included, never a disk walk) —
 * untracked agent junk would make local red while CI is green. Regular files only.
 * Lock carriers — one rule, by content form, never a path list:
 * - file lock: basename in `LOCK_BASENAMES` (unparseable = red);
 * - embedded lock: in any `.json` / `.json.gz` document, at any depth, an object with
 *   `lockfileVersion`, any value under a key whose basename is in `LOCK_BASENAMES`, or a string
 *   parsing as an object with `lockfileVersion`. A `.json` with lock markers that does not
 *   parse (JSONC, trailing comma, `NaN`) is red.
 * Address = the whole value of a `resolved` / `tarball` / `resolution` / `repo` key (any depth
 * in JSON; in pnpm / yarn text the keyed line or flow-mapping entry), judged by one function,
 * `classifyAddress`, which parses it with WHATWG `URL` as npm does — never a fragment.
 * Decisions (2026-11-26, manager unless noted):
 * - allowed: the npmjs origin (scheme, host, default port, no userinfo); loopback and `.test`
 *   (RFC 6761) — no mirror, nothing disclosed; `.invalid` / `.example` / `.internal` red. No D-004
 *   config: one policy value, not a fetch target.
 * - `registry.yarnpkg.com` (yarn v1 default) is no second allowed host: red, fix via `.yarnrc`.
 * - git dependencies (git+ / git: schemes, scp `user@host:path`, pnpm `repo:` or
 *   `gitHosted: true`, berry `….git#commit=`) red whatever the host: it may be internal.
 * - declared non-network forms pass: `file:`, `link:`, `workspace:`, `github:`, `rifty:` (npm
 *   client shadow substitution), berry `npm:` / `portal:` / `patch:` / `exec:`, relative path.
 *   Any other value without a host (e.g. `//host/…`) is red as unreadable.
 * - text locks are accepted only in the notation pnpm / yarn write (YAML is not parsed: `yaml` is
 *   only a `packages/agent` dependency): value plain or quoted without escapes, non-empty, on the
 *   key's line. Escape, tag, anchor, alias, block scalar, explicit key, value off the key line,
 *   continuation, mapping as value → red "non-canonical: regenerate the lock".
 * - no exemptions (2026-12-03, ADR-0583): recorded evidence with a foreign address is redacted to a
 *   `.test` placeholder, a seed is rewritten to the npmjs origin; nothing passes by path. The
 *   guard does not tell a redacted record from a seed: a seed "redacted" to `.test` passes and
 *   fails only at install.
 * Declared limits (not read): yarn berry `patch:` nested descriptors; `gitlab:` / `bitbucket:` /
 * `gist:` red as unreadable while `github:` passes; pnpm git `repo: file:///…` passes (no host);
 * bun.lock(b), deno.lock; `.yarnrc.yml` / `.npmrc` registry settings; `.jsonl`, `.zip`/`.tar`;
 * `.tgz` fixtures (upstream bytes, none carries a lock 2026-11-25); a lock encoded twice (a JSON
 * string of a JSON string); a symlink named as a lock (not followed; its target is read only if
 * itself a carrier); size — each document is read and parsed whole (a 65 MB JSON costs
 * memory/time; past V8's string limit it fails red). Packed tarballs of published packages:
 * `docs/backlog/toolchain-build/packed-tarball-registry-host-guard.md`.
 * Bytes are read from the working tree at index paths: see trap `lockfile-mirror-host`.
 * A refusal carries no bytes of the scanned content — no value, key, embedded-carrier name or
 * parser quote: CI logs are public (ADR-0583). It names the tracked path, the embedded lock's
 * ordinal, a position (line in the decoded file, else the address ordinal) and the sha256 prefix
 * of the refused origin/host/value; the developer reads the bytes locally.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

// Policy, not a fetch target (D-004 governs where rifty fetches): the one registry every
// reader of the repo reaches. A mirror belongs in the user's .npmrc, never in committed bytes.
// Also allowed: loopback and `.test` hosts (see classifyAddress).
export const ALLOWED_ORIGIN = 'https://registry.npmjs.org';

export const LOCK_BASENAMES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
]);
const JSON_LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json']);
const ADDRESS_KEYS = new Set(['resolved', 'tarball', 'resolution', 'repo']);
// Text locks are read only in the form pnpm / yarn write (manager decision 2026-11-26): an address
// key leading a line (yarn v1 `resolved "…"`, YAML `key: …`) or a flow-mapping entry
// (`{…, tarball: …}`); key bare, '…' or "…". Any other notation around an address key is red.
const LINE_KEY = /^(\s*)(["']?)(resolved|tarball|resolution|repo)\2(?::(?=\s|$)|\s)\s*/u;
const FLOW_KEY = /^\s*(["']?)(resolved|tarball|resolution|repo)\1\s*:(?=\s|$)\s*/u;
// An address key behind an explicit-key `?`, a tag or an anchor.
const ODD_KEY =
  /^\s*(?:\?|![^\s]*|&\S+)\s*["']?(?:resolved|tarball|resolution|repo)["']?(?:\s|:|$)/u;
const ALLOWED_NOTE = '(allowed: registry.npmjs.org, loopback, *.test)';
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/iu;
// Declared non-network forms (no host): a value with one of these schemes, or no scheme at all
// (relative path, e.g. npm workspace `packages/foo`). Yarn berry `name@<range>` descriptors use
// the same forms plus its registry-relative `npm:` and local protocols; `rifty:` is the npm
// client's shadow-substitution identity (`packages/npm-client/src/internal/shadow/substitution.ts`).
const NON_NETWORK = new Set([
  'file',
  'link',
  'workspace',
  'github',
  'npm',
  'portal',
  'patch',
  'exec',
  'rifty',
]);
const NON_NETWORK_NOTE =
  '(neither a URL nor a declared non-network form: file:, link:, workspace:, github:, rifty:, relative path)';

const basename = (/** @type {string} */ p) => p.slice(p.lastIndexOf('/') + 1);
const stripBom = (/** @type {string} */ t) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** @typedef {{ key: string, value: string, odd?: string, line?: number }} Address — the whole value of an address key; `odd` = non-canonical notation; `line` = line in a text lock */
/** @typedef {{ carrier: string, value: unknown, format: 'object' | 'json' | 'text', text: string, whole: boolean }} Lock — `text` = the decoded file; `whole` = the file is the lock */

/** @param {unknown} lock @returns {Address[]} */
function objectAddresses(lock) {
  /** @type {Address[]} */
  const out = [];
  const walk = (/** @type {unknown} */ node) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (ADDRESS_KEYS.has(key) && typeof value === 'string') out.push({ key, value });
      else walk(value);
    }
  };
  walk(lock);
  return out;
}

/**
 * The value after an address key, only in a canonical notation: plain (not starting with
 * `! & * | > [ ' "`) or quoted without escapes (`\\` in "…", `''` in '…'), non-empty, on the key's
 * line, nothing after it but `,` / `}` (flow) or a comment (block). `{` = nested mapping (pnpm
 * `resolution: {…}`), no value of its own; an empty `resolution:` heads a block mapping.
 * @returns {{ value: string } | { odd: string } | null}
 */
function textValue(
  /** @type {string} */ key,
  /** @type {string} */ rest,
  /** @type {boolean} */ flow,
) {
  if (rest.startsWith('{')) return key === 'resolution' ? null : { odd: 'mapping as value' };
  if (rest === '' || /^#/u.test(rest))
    return key === 'resolution' ? null : { odd: 'value not on the key line' };
  const tail = flow ? /^\s*(?:[,}]|$)/u : /^\s*(?:#.*)?$/u;
  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    const end = rest.indexOf(quote, 1);
    if (end < 0) return { odd: 'unterminated quote' };
    const inner = rest.slice(1, end);
    if (quote === '"' && inner.includes('\\')) return { odd: 'escape in quotes' };
    if (!tail.test(rest.slice(end + 1))) return { odd: 'text after the quoted value' };
    return { value: inner };
  }
  if (/^[!&*|>[]/u.test(rest)) return { odd: 'tag, anchor, alias or block scalar' };
  const value = (flow ? (rest.split(/[,}]/u)[0] ?? '') : rest.replace(/\s+#.*$/u, '')).trim();
  return { value };
}

/** Address values of a pnpm / yarn text lock. @param {string} text @returns {Address[]} */
function textAddresses(text) {
  /** @type {Address[]} */
  const out = [];
  // pnpm marks a git-hosted tarball with `gitHosted: true` in the same `resolution: {…}`.
  let gitHosted = false;
  let lineNo = 0;
  const odd = (/** @type {string} */ why) =>
    out.push({ key: '', value: '', odd: why, line: lineNo });
  const push = (/** @type {string} */ key, /** @type {ReturnType<typeof textValue>} */ v) => {
    const as = gitHosted && key === 'tarball' ? 'repo' : key;
    if (v && 'odd' in v) out.push({ key: as, value: '', odd: v.odd, line: lineNo });
    else if (v) out.push({ key: as, value: v.value, line: lineNo });
  };
  const lines = text.split('\n');
  /** Indent of the last block-scalar address key: a deeper line under it is a continuation. */
  let scalarIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    lineNo = i + 1;
    gitHosted = /[{,]\s*gitHosted:\s*true\s*[,}]/u.test(line);
    const indent = line.length - line.trimStart().length;
    if (line.trim() && scalarIndent >= 0) {
      if (indent > scalarIndent) odd('continuation line');
      scalarIndent = -1;
    }
    if (ODD_KEY.test(line)) odd('explicit key, tag or anchor on the key');
    const lead = LINE_KEY.exec(line);
    if (lead) {
      const key = lead[3] ?? '';
      const v = textValue(key, line.slice(lead[0].length), false);
      push(key, v);
      if (v && 'value' in v) scalarIndent = lead[1]?.length ?? 0;
    }
    // Flow-mapping entries: brace depth > 0, outside quotes.
    let depth = 0;
    let quote = '';
    for (let p = 0; p < line.length; p++) {
      const c = line[p];
      if (quote) {
        if (c === quote) quote = '';
      } else if (depth > 0 && (c === '"' || c === "'") && /[\s{,:]/u.test(line[p - 1] ?? ' ')) {
        quote = c;
      } else if (c === '}') depth -= 1;
      else if (c === '{' || (c === ',' && depth > 0)) {
        if (c === '{') depth += 1;
        const after = line.slice(p + 1);
        if (ODD_KEY.test(after)) odd('explicit key, tag or anchor on the key');
        const m = FLOW_KEY.exec(after);
        if (m) push(m[2] ?? '', textValue(m[2] ?? '', after.slice(m[0].length), true));
      }
    }
  }
  return out;
}

/** @param {Lock} lock @returns {Address[]} */
function lockAddresses(lock) {
  if (lock.format === 'object') return objectAddresses(lock.value);
  const text = String(lock.value);
  return lock.format === 'json' ? objectAddresses(JSON.parse(text)) : textAddresses(text);
}

const ALLOWED = new URL(ALLOWED_ORIGIN);
// WHATWG URL canonicalizes IPv4 hosts to dotted quads before this test.
const isLoopback = (/** @type {string} */ host) =>
  host === 'localhost' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u.test(host);

/**
 * The one address verdict: the whole value of an address key → null (allowed) or why not.
 * Parsed by WHATWG `URL` as npm reads it, never cut by a pattern first. Allowed: the npmjs
 * origin (scheme, host, default port, no userinfo); loopback and `.test` (RFC 6761) — cannot be
 * a mirror, disclose nothing (manager decision 2026-11-26); declared non-network forms. Git
 * dependencies are refused whatever the host: it may be internal. Anything else that does not
 * parse is refused, never "not an address".
 * @param {Address} address
 * @returns {{ kind: 'host' | 'git' | 'unreadable' | 'noncanonical', label: string } | null}
 */
export function classifyAddress({ key, value: raw, odd }) {
  if (odd) return { kind: 'noncanonical', label: odd };
  let value = raw.trim();
  if (key === 'resolution' && !SCHEME_RE.test(value)) {
    const descriptor = /^(@?[^@\s]+)@(.+)$/u.exec(value); // yarn berry `name@<range>`
    if (descriptor) value = descriptor[2] ?? '';
  }
  const scheme = SCHEME_RE.exec(value)?.[1]?.toLowerCase();
  if (scheme === undefined) {
    const scp = /^[^@/\s]+@([^:/\s]+):/u.exec(value); // git scp form `git@host:o/r.git`
    if (scp) return { kind: 'git', label: scp[1] ?? value };
    return /^[\\/]{2}/u.test(value) ? { kind: 'unreadable', label: value } : null; // `//host/…`
  }
  if (NON_NETWORK.has(scheme)) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { kind: 'unreadable', label: value };
  }
  // yarn berry writes a git dependency as `name@<url>.git#commit=<sha>`.
  const berryGit = key === 'resolution' && /\.git#commit=/u.test(value);
  if (key === 'repo' || scheme === 'git' || scheme.startsWith('git+') || berryGit)
    return { kind: 'git', label: parsed.hostname || value };
  const userinfo = parsed.username !== '' || parsed.password !== '';
  if (!userinfo) {
    const { protocol, hostname, port } = parsed;
    if (protocol === ALLOWED.protocol && hostname === ALLOWED.hostname && port === '') return null;
    if (isLoopback(hostname) || hostname.endsWith('.test')) return null;
  }
  if (!parsed.host) return { kind: 'unreadable', label: value };
  return {
    kind: 'host',
    label: `${parsed.protocol}//${userinfo ? '<userinfo>@' : ''}${parsed.host}`,
  };
}

/**
 * Locks inside a parsed JSON document: an object with `lockfileVersion` at any depth, any value
 * under a lockfile-named key, or a string parsing as an object with `lockfileVersion`.
 * @param {unknown} doc @returns {{ pointer: string, value: unknown, format: Lock['format'] }[]}
 */
function embeddedLocks(doc) {
  /** @type {{ pointer: string, value: unknown, format: Lock['format'] }[]} */
  const out = [];
  const isLockObject = (/** @type {unknown} */ v) =>
    !!v && typeof v === 'object' && !Array.isArray(v) && 'lockfileVersion' in v;
  if (isLockObject(doc)) return [{ pointer: '', value: doc, format: 'object' }];
  const walk = (/** @type {unknown} */ node, /** @type {string} */ pointer) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      const at = `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      const name = basename(key);
      if (value && typeof value === 'object') {
        if (isLockObject(value) || (LOCK_BASENAMES.has(name) && !Array.isArray(value)))
          out.push({ pointer: at, value, format: 'object' });
        else walk(value, at);
      } else if (typeof value === 'string') {
        if (LOCK_BASENAMES.has(name)) {
          out.push({ pointer: at, value, format: JSON_LOCKS.has(name) ? 'json' : 'text' });
        } else if (value.trimStart().startsWith('{') && value.includes('"lockfileVersion"')) {
          try {
            const parsed = JSON.parse(value);
            if (isLockObject(parsed)) out.push({ pointer: at, value: parsed, format: 'object' });
          } catch {
            // Prose quoting a lock fragment, not a lock.
          }
        }
      }
    }
  };
  walk(doc, '');
  return out;
}

const MAYBE_EMBEDS = ['lockfileVersion', ...LOCK_BASENAMES];

class UnparseableDocument extends Error {}

/**
 * Locks of one file. A `.json` with lock markers that does not parse (JSONC, trailing comma,
 * `NaN`) throws `UnparseableDocument`: a closed failure, never a silent pass.
 * @param {string} path @param {Buffer} bytes @returns {Lock[]}
 */
export function lockCarriers(path, bytes) {
  const name = basename(path);
  if (LOCK_BASENAMES.has(name)) {
    const value = stripBom(bytes.toString('utf8'));
    const format = JSON_LOCKS.has(name) ? 'json' : 'text';
    return [{ carrier: path, value, format, text: value, whole: true }];
  }
  let text;
  if (name.endsWith('.json')) text = bytes.toString('utf8');
  else if (name.endsWith('.json.gz')) text = gunzipSync(bytes).toString('utf8');
  else return [];
  text = stripBom(text);
  if (!MAYBE_EMBEDS.some((marker) => text.includes(marker))) return [];
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    throw new UnparseableDocument(`syntax error at ${syntaxErrorAt(text)}`);
  }
  const found = embeddedLocks(doc);
  // Carrier names come from the file's keys: an ordinal instead (ADR-0583).
  return found.map((e, i) => ({
    carrier: e.pointer ? `${path} (embedded lock ${i + 1})` : path,
    value: e.value,
    format: e.format,
    text,
    whole: !e.pointer,
  }));
}

const counted = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many) =>
  `${n} ${n === 1 ? one : many}`;
const HOST_ADVICE = `a registry mirror: rewrite the host to ${ALLOWED_ORIGIN} (keep integrity; npm ci verifies); a git/URL dependency: not allowed in committed locks, use a registry version`;
// Manager decision 2026-11-26: yarn v1's default registry is not a second allowed host.
const YARNPKG = 'https://registry.yarnpkg.com';
const YARNPKG_ADVICE = `yarn v1 writes registry.yarnpkg.com by default: set registry "${ALLOWED_ORIGIN}" in .yarnrc and regenerate the lock`;

/**
 * Where a JSON text stops parsing, as `line N` — V8's message quotes the text and often has no
 * position. A prefix with an error before its end stays bad when extended: binary search.
 * @param {string} text
 */
function syntaxErrorAt(text) {
  const bad = (/** @type {number} */ n) => {
    try {
      JSON.parse(text.slice(0, n));
      return false;
    } catch (error) {
      // Incomplete, not wrong: input ends early, or the error sits at the prefix's end.
      const why = error instanceof Error ? error.message : '';
      if (/Unexpected end of JSON input|Unterminated string/u.test(why)) return false;
      const at = /at position (\d+)/u.exec(why)?.[1];
      return at === undefined || Number(at) < n;
    }
  };
  let lo = 0;
  let hi = text.length;
  if (!bad(hi)) return 'end of input';
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bad(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lineOf(text, Math.max(0, lo - 1));
}

const lineOf = (/** @type {string} */ text, /** @type {number} */ index) => {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < index; i = text.indexOf('\n', i + 1)) n += 1;
  return `line ${n}`;
};

/**
 * Position of an address: its line in the decoded file (a text lock's own line when the file is
 * the lock; else the first occurrence of the value, raw or JSON-escaped once or twice), or its
 * ordinal among the lock's addresses.
 * @param {Lock} lock @param {Address} address @param {number} ordinal
 */
function position(lock, address, ordinal) {
  if (address.line !== undefined)
    return lock.whole ? `line ${address.line}` : `line ${address.line} of the lock`;
  if (address.value) {
    const once = JSON.stringify(address.value).slice(1, -1);
    for (const form of [address.value, once, JSON.stringify(once).slice(1, -1)]) {
      const index = lock.text.indexOf(form);
      if (index >= 0) return lineOf(lock.text, index);
    }
  }
  return `address ${ordinal + 1} of the lock`;
}

/** sha256 prefix naming a refused origin/host/value without printing it. */
export const fingerprint = (/** @type {string} */ label) =>
  `sha256 ${createHash('sha256').update(label).digest('hex').slice(0, 12)}…`;

/** @param {string} kind @param {string} label @param {number} count @param {string} at */
function refusal(kind, label, count, at) {
  const where = `(${fingerprint(label)}, first at ${at})`;
  if (kind === 'git')
    return `${counted(count, 'git dependency address', 'git dependency addresses')} on a host ${where} (git/URL dependencies are not allowed in committed locks: the host may be internal; use a registry version)`;
  if (kind === 'noncanonical')
    return `${counted(count, 'non-canonical address entry', 'non-canonical address entries')} (${label}, first at ${at}) — regenerate the lock with its package manager`;
  if (kind === 'unreadable')
    return `${counted(count, 'unreadable address value', 'unreadable address values')} ${where} ${NON_NETWORK_NOTE}`;
  return `${counted(count, 'address line', 'address lines')} on a foreign origin ${where} ${ALLOWED_NOTE} — ${label === YARNPKG ? YARNPKG_ADVICE : HOST_ADVICE}`;
}

/**
 * @param {string} root
 * @param {string[]} paths repo-relative
 * @returns {{ violations: string[], carriers: number }}
 */
export function checkLockfileRegistry(root, paths) {
  /** @type {string[]} */
  const violations = [];
  let carriers = 0;
  // Only messages the guard writes itself or zlib's (no content) reach the output.
  const message = (/** @type {unknown} */ error) =>
    error instanceof Error ? error.message : String(error);
  for (const path of paths) {
    const name = basename(path);
    if (!LOCK_BASENAMES.has(name) && !name.endsWith('.json') && !name.endsWith('.json.gz'))
      continue;
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat?.isFile()) continue; // deleted in the working tree, a directory or a symlink
    const bytes = readFileSync(join(root, path));
    let found;
    try {
      found = lockCarriers(path, bytes);
    } catch (error) {
      violations.push(
        error instanceof UnparseableDocument
          ? `${path}: .json with lock markers does not parse (${message(error)}) — make the file valid JSON or remove the lock`
          : `${path}: unreadable lock carrier (${message(error)})`,
      );
      continue;
    }
    for (const lock of found) {
      carriers += 1;
      let addresses;
      try {
        addresses = lockAddresses(lock);
      } catch {
        const where = lock.whole
          ? syntaxErrorAt(String(lock.value))
          : `${syntaxErrorAt(String(lock.value))} of the lock`;
        violations.push(
          `${lock.carrier}: unparseable lock (syntax error at ${where}) — regenerate it with its package manager; the guard cannot read its addresses`,
        );
        continue;
      }
      /** @type {Map<string, { kind: string, label: string, count: number, at: string }>} */
      const refused = new Map();
      for (const [ordinal, address] of addresses.entries()) {
        const verdict = classifyAddress(address);
        if (!verdict) continue;
        const id = `${verdict.kind} ${verdict.label}`;
        const entry = refused.get(id) ?? {
          ...verdict,
          count: 0,
          at: position(lock, address, ordinal),
        };
        entry.count += 1;
        refused.set(id, entry);
      }
      for (const { kind, label, count, at } of refused.values())
        violations.push(`${lock.carrier}: ${refusal(kind, label, count, at)}`);
    }
  }
  return { violations, carriers };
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
  // The whole repository from any cwd: from a subdirectory `git ls-files` lists only its subtree.
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const paths = repoPaths(root);
  const { violations, carriers } = checkLockfileRegistry(root, paths);
  const summary = `${carriers} lock carrier(s) scanned`;
  // The tree has ≈ 350: none read (an empty listing) would leave ADR-0583 unchecked, green.
  if (carriers === 0) {
    console.error(
      `✗ lockfile-registry: ${summary} of ${paths.length} tracked path(s) — a scan that read no lock proves nothing`,
    );
    process.exit(1);
  }
  if (violations.length) {
    console.error(`✗ lockfile-registry: ${violations.length} violation(s); ${summary}`);
    for (const v of violations) console.error(`  ${v}`);
    process.exit(1);
  }
  console.log(`✓ lockfile-registry: ${summary}`);
}
