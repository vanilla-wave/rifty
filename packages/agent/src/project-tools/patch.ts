import { NotImplementedError } from '@riftydev/io';
import { ProjectToolError } from './files.ts';

/**
 * Strict unified-diff engine behind `apply_patch` (ADR-0424, ADR-0582 §3): a strict subset of
 * `git apply` — where it accepts a patch the result equals git's. Every line is consumed by the
 * grammar or the patch is rejected; every hunk is checked before anything is returned; each path
 * appears once; git extended headers are an allow-list. Hunks match exactly (no fuzz), anchored
 * as git anchors them, otherwise at the header line or the one place the old text occurs.
 * Pure module. Failures: `ProjectToolError` (`patch-*`), `NotImplementedError` for git features
 * the engine does not implement.
 */

export interface PatchHunk {
  /** The `@@ -a,b +c,d @@` header, verbatim — named in every rejection. */
  readonly header: string;
  readonly oldStart: number;
  readonly newStart: number;
  /** Context + deleted lines — must match the file exactly. */
  readonly oldLines: readonly string[];
  /** Context + added lines — what the matched span becomes. */
  readonly newLines: readonly string[];
  /** Context lines after the last change; 0 anchors the hunk at end of file (git). */
  readonly trailingContext: number;
}

export interface FilePatch {
  /** null = file creation (`--- /dev/null`). */
  readonly oldPath: string | null;
  /** null = file deletion (`+++ /dev/null`). */
  readonly newPath: string | null;
  readonly hunks: readonly PatchHunk[];
  /** `\ No newline at end of file` on the OLD side — the file must lack its final newline. */
  readonly oldNoTrailingNewline: boolean;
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

/** `---`/`+++` name: /dev/null, or `a/`/`b/` + path (git -p1), or one component (git keeps it). */
function stripDiffPath(raw: string): string | null {
  const path = diffPath(raw.replace(/\r$/, ''));
  if (path === '/dev/null') return null;
  if (/^[ab]\/./.test(path)) return path.slice(2);
  if (path.includes('/'))
    throw malformed(
      `path ${path} needs an a/ or b/ prefix — git apply would strip its first directory`,
    );
  return path;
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
      } catch {
        throw malformed('quoted path is not UTF-8');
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

/** Allowed git extended headers; anything else rejects. */
interface GitHeaders {
  renameFrom?: string;
  renameTo?: string;
  created?: boolean;
  deleted?: boolean;
}

function gitHeader(line: string, headers: GitHeaders): void {
  const value = (prefix: string) => line.slice(prefix.length).replace(/\r$/, '');
  if (/^(?:index |similarity index |dissimilarity index )/.test(line)) return;
  if (line.startsWith('copy from ') || line.startsWith('copy to '))
    throw new NotImplementedError('agent.apply_patch.copy');
  if (line.startsWith('old mode ') || line.startsWith('new mode '))
    throw new NotImplementedError('agent.apply_patch.mode');
  if (line.startsWith('new file mode ')) {
    if (value('new file mode ') !== '100644')
      throw new NotImplementedError('agent.apply_patch.mode');
    headers.created = true;
  } else if (line.startsWith('deleted file mode ')) headers.deleted = true;
  else if (line.startsWith('rename from ')) headers.renameFrom = diffPath(value('rename from '));
  else if (line.startsWith('rename to ')) headers.renameTo = diffPath(value('rename to '));
  else throw malformed(`malformed patch — unsupported git header "${line}"`);
}

/** Parse a unified diff into per-file patches. Throws on any line the grammar does not consume. */
export function parseUnifiedPatch(patch: string): FilePatch[] {
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.some((line) => /^(?:GIT binary patch|Binary files .+ differ)\r?$/.test(line)))
    throw new NotImplementedError('agent.apply_patch.binary');
  const at = (index: number) => lines[index] ?? '';
  const fileStart = (index: number) =>
    at(index).startsWith('diff ') ||
    (at(index).startsWith('--- ') && at(index + 1).startsWith('+++ '));
  const onlyBlankFrom = (index: number) => lines.slice(index).every((line) => line.trim() === '');
  const files: FilePatch[] = [];
  const seen = new Set<string>();
  let i = 0;
  // Preamble (commit message, `Index:`): anything but a hunk, which would be lost.
  while (i < lines.length && !fileStart(i)) {
    if (at(i).startsWith('@@'))
      throw malformed(`malformed patch — hunk "${at(i)}" before any file header`);
    if (at(i).startsWith('--- '))
      throw malformed(`malformed patch — "${at(i)}" is not followed by a +++ line`);
    i += 1;
  }
  while (i < lines.length) {
    const headers: GitHeaders = {};
    let git = false;
    if (at(i).startsWith('diff ')) {
      git = at(i).startsWith('diff --git ');
      const start = at(i);
      i += 1;
      while (i < lines.length && !at(i).startsWith('--- ') && !at(i).startsWith('diff ')) {
        if (!git) throw malformed(`malformed patch — unexpected line "${at(i)}" after "${start}"`);
        gitHeader(at(i), headers);
        i += 1;
      }
      if (!at(i).startsWith('--- ')) {
        if (!git) throw malformed(`malformed patch — "${start}" has no file diff`);
        if (headers.renameFrom !== undefined || headers.renameTo !== undefined)
          throw new NotImplementedError('agent.apply_patch.rename-without-hunks');
        if (headers.created || headers.deleted)
          throw new NotImplementedError('agent.apply_patch.empty-file');
        throw malformed(`malformed patch — "${start}" has no file diff`);
      }
    }
    const minus = at(i);
    if (!at(i + 1).startsWith('+++ '))
      throw malformed(`malformed patch — "${minus}" is not followed by a +++ line`);
    const oldPath = stripDiffPath(minus.slice(4));
    const newPath = stripDiffPath(at(i + 1).slice(4));
    const name = newPath ?? oldPath ?? undefined;
    if (oldPath === null && newPath === null)
      throw malformed('malformed patch — both sides are /dev/null');
    const rename = headers.renameFrom !== undefined || headers.renameTo !== undefined;
    if (
      rename &&
      (headers.renameFrom !== oldPath || headers.renameTo !== newPath || oldPath === newPath)
    )
      throw malformed(`malformed patch — rename headers disagree with ${minus}`, { path: name });
    if (!rename && oldPath !== null && newPath !== null && oldPath !== newPath)
      throw malformed(
        `malformed patch — ${oldPath} and ${newPath} differ without git rename headers`,
        { path: name },
      );
    for (const path of new Set([oldPath, newPath])) {
      if (path === null) continue;
      if (seen.has(path))
        throw new ProjectToolError('patch-path-repeated', `${path} appears twice in the patch`, {
          path,
        });
      seen.add(path);
    }
    i += 2;
    const hunks: PatchHunk[] = [];
    let oldNoTrailingNewline = false;
    let newNoTrailingNewline = false;
    while (i < lines.length && at(i).startsWith('@@')) {
      const header = at(i);
      const match = HUNK_RE.exec(header);
      if (!match)
        throw malformed(`malformed patch — invalid hunk header "${header}"`, {
          path: name,
          hunk: header,
        });
      const oldCount = match[2] === undefined ? 1 : Number(match[2]);
      const newCount = match[4] === undefined ? 1 : Number(match[4]);
      if (oldCount === 0 && newCount === 0)
        throw malformed(`malformed patch — hunk ${header} has no lines`, {
          path: name,
          hunk: header,
        });
      i += 1;
      const oldLines: string[] = [];
      const newLines: string[] = [];
      let trailingContext = 0;
      let lastSide: 'old' | 'new' | 'both' = 'both';
      while (oldLines.length < oldCount || newLines.length < newCount) {
        if (i >= lines.length)
          throw malformed(`malformed patch — hunk ${header} ends before its declared counts`, {
            path: name,
            hunk: header,
          });
        const body = at(i);
        const side =
          body === '' ? 'both' : ({ ' ': 'both', '-': 'old', '+': 'new' } as const)[body[0] ?? ''];
        if (body.startsWith('\\')) {
          if (lastSide !== 'new') oldNoTrailingNewline = true;
          if (lastSide !== 'old') newNoTrailingNewline = true;
          i += 1;
          continue;
        }
        if (side === undefined)
          throw malformed(`malformed patch — unexpected line "${body}" inside hunk ${header}`, {
            path: name,
            hunk: header,
          });
        // A blank line is an empty context line (git, GNU diff).
        const text = body.slice(1);
        if (side !== 'new') oldLines.push(text);
        if (side !== 'old') newLines.push(text);
        if (oldLines.length > oldCount || newLines.length > newCount)
          throw malformed(`malformed patch — hunk ${header} body exceeds its declared counts`, {
            path: name,
            hunk: header,
          });
        trailingContext = side === 'both' ? trailingContext + 1 : 0;
        lastSide = side;
        i += 1;
      }
      if (at(i).startsWith('\\')) {
        if (lastSide !== 'new') oldNoTrailingNewline = true;
        if (lastSide !== 'old') newNoTrailingNewline = true;
        i += 1;
      }
      hunks.push({
        header,
        oldStart: Number(match[1]),
        newStart: Number(match[3]),
        oldLines,
        newLines,
        trailingContext,
      });
    }
    if (hunks.length === 0)
      throw malformed(`malformed patch — no hunks for ${name ?? '(unknown)'}`, { path: name });
    files.push({ oldPath, newPath, hunks, oldNoTrailingNewline, newNoTrailingNewline });
    if (i < lines.length && !fileStart(i)) {
      if (!onlyBlankFrom(i))
        throw malformed(
          `malformed patch — unexpected line "${at(i)}" after hunk ${hunks.at(-1)?.header}`,
          {
            path: name,
          },
        );
      i = lines.length;
    }
  }
  if (files.length === 0) throw malformed('no file diffs found — expected a standard unified diff');
  return files;
}

function sliceMatches(lines: readonly string[], at: number, expected: readonly string[]): boolean {
  for (let k = 0; k < expected.length; k += 1) {
    if (lines[at + k] !== expected[k]) return false;
  }
  return true;
}

/**
 * git's placement: a hunk at line ≤1 matches at the start, one without trailing context at the
 * end; else at its header's new-side line, else the single place its old text occurs. Stricter
 * than git (rejects): an anchored hunk whose old text also occurs elsewhere unless its header
 * points at the anchor; a context-free insertion before end of file (git appends it at the end).
 */
function locateHunk(
  lines: readonly string[],
  lineCount: number,
  hunk: PatchHunk,
  path: string,
): number {
  const size = hunk.oldLines.length;
  const fits = (at: number) =>
    at >= 0 && at + size <= lineCount && sliceMatches(lines, at, hunk.oldLines);
  const mismatch = () =>
    new ProjectToolError(
      'patch-hunk-mismatch',
      `hunk ${hunk.header} does not match the current content of ${path}`,
      {
        path,
        hunk: hunk.header,
      },
    );
  const ambiguous = (count: number) =>
    new ProjectToolError(
      'patch-hunk-ambiguous',
      `hunk ${hunk.header} matches ${count} positions in ${path} — ambiguous`,
      { path, hunk: hunk.header },
    );
  const expected = Math.max(hunk.newStart - 1, 0);
  const matches: number[] = [];
  if (size > 0) for (let at = 0; at + size <= lineCount; at += 1) if (fits(at)) matches.push(at);
  const begin = hunk.oldStart <= 1;
  const end = hunk.trailingContext === 0;
  if (begin || end) {
    const at = begin ? 0 : lineCount - size;
    if ((begin && end && lineCount !== size) || !fits(at)) throw mismatch();
    if (size === 0 && !begin && hunk.oldStart < lineCount) throw mismatch();
    // git takes the anchored place; rifty also wants it unambiguous or where the header says.
    if (matches.length > 1 && at !== expected) throw ambiguous(matches.length);
    return at;
  }
  if (fits(expected)) return expected;
  if (matches.length === 1) return matches[0] ?? 0;
  if (matches.length === 0) throw mismatch();
  throw ambiguous(matches.length);
}

function applyHunks(content: string, filePatch: FilePatch, path: string): string {
  let lines = content.split('\n');
  const finalNewline = content === '' || content.endsWith('\n');
  let touchesLast = false;
  let touchesEnd = false;
  for (const hunk of filePatch.hunks) {
    const lineCount = lines.length - (lines.at(-1) === '' ? 1 : 0);
    const at = locateHunk(lines, lineCount, hunk, path);
    const end = at + hunk.oldLines.length === lineCount;
    touchesLast ||= end && hunk.oldLines.length > 0;
    touchesEnd ||= end;
    lines = [...lines.slice(0, at), ...hunk.newLines, ...lines.slice(at + hunk.oldLines.length)];
  }
  // The old side's final newline must be what the patch says it is (git compares it).
  if (filePatch.oldNoTrailingNewline ? finalNewline || !touchesLast : touchesLast && !finalNewline)
    throw new ProjectToolError(
      'patch-hunk-mismatch',
      `hunk ${filePatch.hunks.at(-1)?.header} does not match the end of ${path} (final newline)`,
      { path, hunk: filePatch.hunks.at(-1)?.header },
    );
  let next = lines.join('\n');
  if (filePatch.newNoTrailingNewline) next = next.replace(/\n$/, '');
  else if (touchesEnd && next && !next.endsWith('\n')) next += '\n';
  return next;
}

/**
 * Plan the writes/deletes a patch produces against the current tree. `read` returns a file's
 * text or null when absent. Fully validated before anything is returned — a failing hunk rejects
 * the WHOLE patch. A rename writes the new path before deleting the old one.
 */
export function planUnifiedPatch(
  patch: string,
  read: (path: string) => string | null,
): PlannedChange[] {
  const changes: PlannedChange[] = [];
  const absent = (path: string) => {
    if (read(path) !== null)
      throw new ProjectToolError('patch-file-exists', `cannot create ${path} — it already exists`, {
        path,
      });
  };
  for (const filePatch of parseUnifiedPatch(patch)) {
    if (filePatch.oldPath === null) {
      const path = filePatch.newPath;
      if (path === null) throw malformed('malformed patch — both sides /dev/null');
      absent(path);
      const badHunk = filePatch.hunks.find((hunk) => hunk.oldLines.length > 0);
      if (badHunk) {
        throw new ProjectToolError(
          'patch-new-file-context',
          `hunk ${badHunk.header} deletes/keeps lines in new file ${path}`,
          { path, hunk: badHunk.header },
        );
      }
      changes.push({ path, action: 'write', content: applyHunks('', filePatch, path) });
      continue;
    }
    const text = read(filePatch.oldPath);
    if (text === null) {
      throw new ProjectToolError(
        'patch-file-missing',
        `${filePatch.oldPath} does not exist in the workspace`,
        { path: filePatch.oldPath },
      );
    }
    if (filePatch.newPath === null) {
      // A deletion's hunks hold only `-` lines: fewer than the file's lines leave content behind.
      const removed = filePatch.hunks.reduce((sum, hunk) => sum + hunk.oldLines.length, 0);
      const lineCount = text.split('\n').length - (text.endsWith('\n') || text === '' ? 1 : 0);
      if (removed < lineCount || applyHunks(text, filePatch, filePatch.oldPath) !== '') {
        throw new ProjectToolError(
          'patch-delete-leftover',
          `deletion leaves unmentioned content in ${filePatch.oldPath}`,
          { path: filePatch.oldPath },
        );
      }
      changes.push({ path: filePatch.oldPath, action: 'delete' });
      continue;
    }
    const content = applyHunks(text, filePatch, filePatch.oldPath);
    if (filePatch.newPath !== filePatch.oldPath) absent(filePatch.newPath);
    changes.push({ path: filePatch.newPath, action: 'write', content });
    if (filePatch.newPath !== filePatch.oldPath)
      changes.push({ path: filePatch.oldPath, action: 'delete' });
  }
  return changes;
}
