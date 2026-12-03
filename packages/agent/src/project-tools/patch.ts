import { NotImplementedError } from '@riftydev/io';
import { ProjectToolError } from './files.ts';

/**
 * Unified-diff engine behind `apply_patch` — main's (ADR-0424) with four gates (ADR-0582 §3):
 * `copy` throws, a rename onto an existing file rejects, a file in two diffs rejects, and one file
 * spelled two ways on `---`/`+++` is one edit (paths compared canonically). Otherwise:
 * accepts standard unified diffs (what models emit), rejects on ANY hunk
 * mismatch (no fuzz — every context/deletion line must match exactly),
 * reporting the failing hunk. Position drift alone is tolerated: a hunk whose
 * line numbers are stale still applies when its exact old text matches at
 * exactly one position. Pure module. Failures: `ProjectToolError` (`patch-*`).
 */

export interface PatchHunk {
  /** The `@@ -a,b +c,d @@` header, verbatim — named in every rejection. */
  readonly header: string;
  readonly oldStart: number;
  /** Context + deleted lines — must match the file exactly. */
  readonly oldLines: readonly string[];
  /** Context + added lines — what the matched span becomes. */
  readonly newLines: readonly string[];
}

export interface FilePatch {
  /** null = file creation (`--- /dev/null`). */
  readonly oldPath: string | null;
  /** null = file deletion (`+++ /dev/null`). */
  readonly newPath: string | null;
  readonly hunks: readonly PatchHunk[];
  /** `\ No newline at end of file` on the NEW side — output drops the final newline. */
  readonly newNoTrailingNewline: boolean;
}

export interface PlannedChange {
  readonly path: string;
  readonly action: 'write' | 'delete';
  /** Present for `write`. */
  readonly content?: string;
}

function malformed(message: string, detail: { path?: string; hunk?: string } = {}) {
  return new ProjectToolError('patch-malformed', message, detail);
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function stripDiffPath(raw: string): string | null {
  const path = diffPath(raw.replace(/\r$/, ''));
  if (path === '/dev/null') return null;
  return path.replace(/^[ab]\//, '');
}

function diffPath(raw: string): string {
  if (!raw.startsWith('"')) {
    const path = raw.split('\t')[0] ?? '';
    if (!path) throw malformed('empty file path');
    return path;
  }
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  const escapes: Record<string, number> = {
    a: 7,
    b: 8,
    t: 9,
    n: 10,
    v: 11,
    f: 12,
    r: 13,
    '\\': 92,
    '"': 34,
    "'": 39,
    '?': 63,
  };
  for (let index = 1; index < raw.length; ) {
    const char = raw[index];
    if (char === '"') {
      if (index + 1 < raw.length && raw[index + 1] !== '\t')
        throw malformed('invalid quoted path suffix');
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
          Uint8Array.from(bytes),
        );
      } catch (error) {
        // The decoder's own error stays the cause (and the agent tool's text).
        throw new ProjectToolError(
          'patch-malformed',
          error instanceof Error ? error.message : String(error),
          { cause: error },
        );
      }
    }
    if (char === '\\') {
      index++;
      const octal = /^[0-7]{1,3}/.exec(raw.slice(index))?.[0];
      if (octal) {
        const value = Number.parseInt(octal, 8);
        if (value > 255) throw malformed('invalid quoted path byte');
        bytes.push(value);
        index += octal.length;
      } else {
        const value = escapes[raw[index] ?? ''];
        if (value === undefined) throw malformed('invalid quoted path escape');
        bytes.push(value);
        index++;
      }
    } else {
      const value = raw.codePointAt(index);
      if (value === undefined) throw malformed('incomplete quoted path');
      const text = String.fromCodePoint(value);
      bytes.push(...encoder.encode(text));
      index += text.length;
    }
  }
  throw malformed('unterminated quoted path');
}

/** A diff path as one project-relative key: `.`/empty segments dropped, `..` folded. */
export function canonicalPatchPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return (path.startsWith('/') ? '/' : '') + parts.join('/');
}

/**
 * Parse a unified diff into per-file patches. Throws on malformed input, on a `copy from`/`copy
 * to` line naming the rename-shaped file diff right after it, and on a file (by `canonical` path)
 * in two file diffs — the gates in patch order, copy before repeat at one header.
 */
export function parseUnifiedPatch(
  patch: string,
  canonical: (path: string) => string = canonicalPatchPath,
): FilePatch[] {
  const lines = patch.split('\n');
  if (lines.some((line) => /^(?:GIT binary patch|Binary files .+ differ)\r?$/.test(line)))
    throw new NotImplementedError('agent.apply_patch.binary');
  const files: FilePatch[] = [];
  const seen = new Set<string>();
  // Paths named by `copy from`/`copy to` lines main skipped; dropped at each `diff --git` line and
  // file header, so they apply only to the file diff right after them.
  let copyFrom = new Set<string>();
  let copyTo = new Set<string>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.startsWith('--- ')) {
      if (line.startsWith('diff --git ')) {
        copyFrom = new Set();
        copyTo = new Set();
      }
      const named = /^copy (from|to) (.*?)\r?$/.exec(line);
      if (named) {
        // git quotes unusual names; a line that does not unquote is prose.
        let path = named[2] ?? '';
        try {
          path = diffPath(path);
        } catch {}
        (named[1] === 'from' ? copyFrom : copyTo).add(canonical(path));
      }
      i += 1;
      continue;
    }
    const oldPath = stripDiffPath(line.slice(4));
    const plusLine = lines[i + 1] ?? '';
    if (!plusLine.startsWith('+++ ')) {
      throw malformed(`malformed patch — "${line}" is not followed by a +++ line`);
    }
    const newPath = stripDiffPath(plusLine.slice(4));
    if (oldPath === null && newPath === null) {
      throw malformed('malformed patch — both sides are /dev/null');
    }
    // A copy that names this rename-shaped diff: main wrote the new path and deleted the source.
    // A copy line naming other paths, or before a diff of one path, is prose.
    const renameShaped =
      oldPath !== null && newPath !== null && canonical(oldPath) !== canonical(newPath);
    const named =
      (oldPath !== null && copyFrom.has(canonical(oldPath))) ||
      (newPath !== null && copyTo.has(canonical(newPath)));
    if (renameShaped && named) throw new NotImplementedError('agent.apply_patch.copy');
    copyFrom = new Set();
    copyTo = new Set();
    // main planned two writes of one file: a partial write when the second fails.
    for (const key of new Set(
      [oldPath, newPath].flatMap((path) => (path === null ? [] : [canonical(path)])),
    )) {
      if (seen.has(key))
        throw new ProjectToolError('patch-path-repeated', `${key} appears twice in the patch`, {
          path: key,
        });
      seen.add(key);
    }
    i += 2;
    const hunks: PatchHunk[] = [];
    let newNoTrailingNewline = false;
    while (i < lines.length) {
      const hunkHead = lines[i] ?? '';
      const match = HUNK_RE.exec(hunkHead);
      if (!match) break;
      const header = hunkHead;
      const oldStart = Number(match[1]);
      const oldCount = match[2] === undefined ? 1 : Number(match[2]);
      const newCount = match[4] === undefined ? 1 : Number(match[4]);
      i += 1;
      const oldLines: string[] = [];
      const newLines: string[] = [];
      let lastSide: 'old' | 'new' | 'both' = 'both';
      while (i < lines.length && (oldLines.length < oldCount || newLines.length < newCount)) {
        const body = lines[i] ?? '';
        if (body.startsWith(' ')) {
          oldLines.push(body.slice(1));
          newLines.push(body.slice(1));
          lastSide = 'both';
        } else if (body.startsWith('-')) {
          oldLines.push(body.slice(1));
          lastSide = 'old';
        } else if (body.startsWith('+')) {
          newLines.push(body.slice(1));
          lastSide = 'new';
        } else if (body.startsWith('\\')) {
          // "\ No newline at end of file" — only the NEW side changes output.
          if (lastSide !== 'old') newNoTrailingNewline = true;
        } else if (body === '') {
          // Tolerate a blank line models emit for an empty context line.
          oldLines.push('');
          newLines.push('');
          lastSide = 'both';
        } else {
          throw malformed(`malformed patch — unexpected line "${body}" inside hunk ${header}`, {
            path: newPath ?? oldPath ?? undefined,
            hunk: header,
          });
        }
        i += 1;
      }
      // Trailing no-newline marker after the last counted line.
      if (i < lines.length && (lines[i] ?? '').startsWith('\\')) {
        if (lastSide !== 'old') newNoTrailingNewline = true;
        i += 1;
      }
      if (oldLines.length !== oldCount || newLines.length !== newCount) {
        throw malformed(
          `malformed patch — hunk ${header} body does not match its declared counts`,
          {
            path: newPath ?? oldPath ?? undefined,
            hunk: header,
          },
        );
      }
      hunks.push({ header, oldStart, oldLines, newLines });
    }
    if (hunks.length === 0) {
      throw malformed(`malformed patch — no hunks for ${newPath ?? oldPath ?? '(unknown)'}`, {
        path: newPath ?? oldPath ?? undefined,
      });
    }
    files.push({ oldPath, newPath, hunks, newNoTrailingNewline });
  }
  if (files.length === 0) {
    throw malformed('no file diffs found — expected a standard unified diff');
  }
  return files;
}

function sliceMatches(lines: readonly string[], at: number, expected: readonly string[]): boolean {
  if (at < 0 || at + expected.length > lines.length) return false;
  for (let k = 0; k < expected.length; k += 1) {
    if (lines[at + k] !== expected[k]) return false;
  }
  return true;
}

function locateHunk(
  lines: readonly string[],
  hunk: PatchHunk,
  minIndex: number,
  path: string,
  offset = 0,
): number {
  // Exact position first (header line numbers), then a UNIQUE exact-text match
  // anywhere at/after the previous hunk — offset drift ok, fuzz never.
  const headerAt = hunk.oldStart - 1 + offset;
  if (headerAt >= minIndex && sliceMatches(lines, headerAt, hunk.oldLines)) return headerAt;
  const matches: number[] = [];
  for (let at = minIndex; at + hunk.oldLines.length <= lines.length; at += 1) {
    if (sliceMatches(lines, at, hunk.oldLines)) matches.push(at);
  }
  if (matches.length === 1) return matches[0] ?? 0;
  if (matches.length === 0) {
    throw new ProjectToolError(
      'patch-hunk-mismatch',
      `hunk ${hunk.header} does not match the current content of ${path}`,
      { path, hunk: hunk.header },
    );
  }
  throw new ProjectToolError(
    'patch-hunk-ambiguous',
    `hunk ${hunk.header} matches ${matches.length} positions in ${path} — ambiguous`,
    { path, hunk: hunk.header },
  );
}

function applyHunks(content: string, filePatch: FilePatch, path: string): string {
  let lines = content.split('\n');
  let searchFrom = 0;
  let offset = 0;
  let touchesEnd = false;
  for (const hunk of filePatch.hunks) {
    const lineCount = lines.length - (lines.at(-1) === '' ? 1 : 0);
    if (hunk.oldLines.length === 0) {
      // Pure insertion into an empty region: anchor by header position.
      const at = Math.min(Math.max(hunk.oldStart + offset, searchFrom), lineCount);
      touchesEnd ||= at === lineCount;
      lines = [...lines.slice(0, at), ...hunk.newLines, ...lines.slice(at)];
      searchFrom = at + hunk.newLines.length;
      offset = at - hunk.oldStart + hunk.newLines.length;
      continue;
    }
    const at = locateHunk(lines, hunk, searchFrom, path, offset);
    touchesEnd ||= at + hunk.oldLines.length === lineCount;
    lines = [...lines.slice(0, at), ...hunk.newLines, ...lines.slice(at + hunk.oldLines.length)];
    searchFrom = at + hunk.newLines.length;
    offset = at - (hunk.oldStart - 1) + hunk.newLines.length - hunk.oldLines.length;
  }
  let next = lines.join('\n');
  if (filePatch.newNoTrailingNewline) next = next.replace(/\n$/, '');
  else if (touchesEnd && next && !next.endsWith('\n')) next += '\n';
  return next;
}

/**
 * Plan the writes/deletes a patch produces against the current tree. `read`
 * returns a file's text or null when absent. Every hunk the parser reads is
 * matched before anything is returned; lines it skips are not read at all
 * (ADR-0582 §3 known limitations). `canonical` keys a path: two spellings of
 * one file must map to one key.
 */
export function planUnifiedPatch(
  patch: string,
  read: (path: string) => string | null,
  canonical: (path: string) => string = canonicalPatchPath,
): PlannedChange[] {
  const files = parseUnifiedPatch(patch, canonical);
  const changes: PlannedChange[] = [];
  for (const filePatch of files) {
    if (filePatch.oldPath === null) {
      const path = filePatch.newPath;
      if (path === null) throw malformed('malformed patch — both sides /dev/null');
      if (read(path) !== null) {
        throw new ProjectToolError(
          'patch-file-exists',
          `cannot create ${path} — it already exists`,
          {
            path,
          },
        );
      }
      const badHunk = filePatch.hunks.find((hunk) => hunk.oldLines.length > 0);
      if (badHunk) {
        throw new ProjectToolError(
          'patch-new-file-context',
          `hunk ${badHunk.header} deletes/keeps lines in new file ${path}`,
          { path, hunk: badHunk.header },
        );
      }
      const body = filePatch.hunks.flatMap((hunk) => [...hunk.newLines]).join('\n');
      const content = filePatch.newNoTrailingNewline ? body : `${body}\n`;
      changes.push({ path, action: 'write', content });
      continue;
    }
    const current = read(filePatch.oldPath);
    if (current === null) {
      throw new ProjectToolError(
        'patch-file-missing',
        `${filePatch.oldPath} does not exist in the workspace`,
        { path: filePatch.oldPath },
      );
    }
    if (filePatch.newPath === null) {
      if (applyHunks(current, filePatch, filePatch.oldPath) !== '') {
        throw new ProjectToolError(
          'patch-delete-leftover',
          `deletion leaves unmentioned content in ${filePatch.oldPath}`,
          { path: filePatch.oldPath },
        );
      }
      changes.push({ path: filePatch.oldPath, action: 'delete' });
      continue;
    }
    const content = applyHunks(current, filePatch, filePatch.oldPath);
    // One file spelled two ways is an edit: main renamed it onto itself and deleted it.
    const rename = canonical(filePatch.newPath) !== canonical(filePatch.oldPath);
    // main overwrote the target.
    if (rename && read(filePatch.newPath) !== null)
      throw new ProjectToolError(
        'patch-file-exists',
        `cannot create ${filePatch.newPath} — it already exists`,
        { path: filePatch.newPath },
      );
    changes.push({ path: filePatch.newPath, action: 'write', content });
    if (rename) changes.push({ path: filePatch.oldPath, action: 'delete' });
  }
  return changes;
}
