#!/usr/bin/env node
/**
 * `pnpm changes:fold` (docs/public/publishing.md §Changelog fragments): moves
 * every `changes/*.md` fragment (repo root, `<group>/<pkg>/`) into the sibling
 * CHANGELOG.md above its newest entry, newest first, then deletes it. Any
 * other entry under `changes/` refuses the fold.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GROUPS = ['apps', 'examples', 'packages', 'services', 'tools'];
const BULLET = /^[-*] /u;
const HEADING = /^#{2,} /u;
const UNRELEASED = /^## \[?Unreleased\]?\s*$/iu;

/** CHANGELOG dir ('' = root) → its fragment paths, repo-relative. */
export function findFragments(root) {
  const dirs = [''];
  for (const group of GROUPS) {
    if (!existsSync(join(root, group))) continue;
    for (const e of readdirSync(join(root, group), { withFileTypes: true })) {
      if (e.isDirectory()) dirs.push(`${group}/${e.name}`);
    }
  }
  const found = new Map();
  for (const dir of dirs) {
    const changes = join(root, dir, 'changes');
    if (!existsSync(changes)) continue;
    const prefix = dir ? `${dir}/changes/` : 'changes/';
    const files = readdirSync(changes, { withFileTypes: true }).map((e) => {
      if (!e.isFile() || !e.name.endsWith('.md')) {
        throw new Error(`${prefix}${e.name}: not a flat *.md fragment`);
      }
      return prefix + e.name;
    });
    if (files.length === 0) continue;
    if (!existsSync(join(root, dir, 'CHANGELOG.md'))) {
      throw new Error(`${prefix}: fragments without a sibling CHANGELOG.md`);
    }
    found.set(dir, files);
  }
  return found;
}

/** Newest first by the first-parent commit that added each path (merge order
 *  on main). Fallback: a path with no adding commit (uncommitted, shallow
 *  clone) counts as newest; ties by path. */
export function newestFirst(root, paths) {
  const log = execFileSync(
    'git',
    [
      'log',
      '--first-parent',
      '--diff-merges=first-parent',
      '--diff-filter=A',
      '--no-renames',
      '--format=',
      '--name-only',
      '-z',
      '--',
      ...paths,
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  const added = log.split('\0').map((p) => p.trim());
  const rank = (p) => added.indexOf(p);
  return [...paths].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/** `block` above the newest entry: the first bullet or subheading after the
 *  title, under an Unreleased heading when that comes first. */
export function insertEntries(changelog, block) {
  const lines = changelog.split('\n');
  const entryAt = (from) =>
    lines.findIndex((l, n) => n >= from && (BULLET.test(l) || HEADING.test(l)));
  let at = entryAt(lines[0]?.startsWith('# ') ? 1 : 0);
  if (at !== -1 && UNRELEASED.test(lines[at])) {
    const next = entryAt(at + 1);
    if (next === -1) return `${lines.slice(0, at + 1).join('\n')}\n\n${block}\n`;
    at = next;
  }
  if (at === -1) return `${changelog.trimEnd()}\n\n${block}\n`;
  const gap = BULLET.test(lines[at]) ? [] : [''];
  return [...lines.slice(0, at), ...block.split('\n'), ...gap, ...lines.slice(at)].join('\n');
}

/** Folds all fragments; returns the folded paths. Validates before writing. */
export function fold(root) {
  const writes = [];
  for (const [dir, files] of findFragments(root)) {
    const ordered = newestFirst(root, files);
    const entries = ordered.map((p) => {
      const text = readFileSync(join(root, p), 'utf8').trim();
      if (!text) throw new Error(`${p}: empty fragment`);
      return text;
    });
    const changelog = join(root, dir, 'CHANGELOG.md');
    const text = insertEntries(readFileSync(changelog, 'utf8'), entries.join('\n'));
    writes.push({ dir, ordered, changelog, text });
  }
  for (const { dir, ordered, changelog, text } of writes) {
    writeFileSync(changelog, text);
    for (const p of ordered) rmSync(join(root, p));
    const changes = join(root, dir, 'changes');
    if (readdirSync(changes).length === 0) rmSync(changes, { recursive: true });
  }
  return writes.flatMap((w) => w.ordered);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folded = fold(fileURLToPath(new URL('../..', import.meta.url)));
  for (const p of folded) process.stdout.write(`folded ${p}\n`);
  process.stdout.write(`${folded.length} fragment(s) folded\n`);
}
