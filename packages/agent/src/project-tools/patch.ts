import { NotImplementedError } from '@riftydev/io';
import { ProjectToolError } from './files.ts';

/**
 * Strict unified-diff engine behind `apply_patch` (ADR-0424 §7, ADR-0582 §3). Never loses an edit:
 * every `@@` line and every line that reads as hunk body belongs to a hunk whose body is exactly
 * its counted lines, or the patch is rejected whole; prose around and between file diffs (fences,
 * `diff`/`index`/`Index:` lines, blank lines) is skipped. Each path appears once; git extended
 * headers the engine does not implement throw. Hunks match exactly (no fuzz): at the header line
 * if the old text is there, otherwise at the one place it occurs; ambiguity rejects.
 * Pure module. Failures: `ProjectToolError` (`patch-*`), `NotImplementedError`.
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

/** A line that could be part of a hunk: skipping it could lose an edit. */
function editLike(line: string): boolean {
  return /^[@ +\-\\]/.test(line);
}

/** Git extended headers of the next file diff; the ones the engine does not implement throw. */
interface GitHeaders {
  renameFrom?: string;
  renameTo?: string;
  created?: boolean;
  deleted?: boolean;
}

/** Returns false for a line that is not a git extended header (prose). */
function gitHeader(line: string, headers: GitHeaders): boolean {
  const value = (prefix: string) => diffPath(line.slice(prefix.length).replace(/\r$/, ''));
  if (line.startsWith('copy from ') || line.startsWith('copy to '))
    throw new NotImplementedError('agent.apply_patch.copy');
  if (line.startsWith('old mode ') || line.startsWith('new mode '))
    throw new NotImplementedError('agent.apply_patch.mode');
  if (line.startsWith('new file mode ')) {
    if (!/^new file mode 100644\r?$/.test(line))
      throw new NotImplementedError('agent.apply_patch.mode');
    headers.created = true;
  } else if (line.startsWith('deleted file mode ')) headers.deleted = true;
  else if (line.startsWith('rename from ')) headers.renameFrom = value('rename from ');
  else if (line.startsWith('rename to ')) headers.renameTo = value('rename to ');
  else return false;
  return true;
}

/** Headers no file diff consumed: the change they describe would be lost. */
function unconsumed(headers: GitHeaders): void {
  if (headers.renameFrom !== undefined || headers.renameTo !== undefined)
    throw new NotImplementedError('agent.apply_patch.rename-without-hunks');
  if (headers.created || headers.deleted)
    throw new NotImplementedError('agent.apply_patch.empty-file');
}

/** Parse a unified diff into per-file patches. Throws rather than skip anything that may be an edit. */
export function parseUnifiedPatch(patch: string): FilePatch[] {
  const lines = patch.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.some((line) => /^(?:GIT binary patch|Binary files .+ differ)\r?$/.test(line)))
    throw new NotImplementedError('agent.apply_patch.binary');
  const at = (index: number) => lines[index] ?? '';
  const files: {
    oldPath: string | null;
    newPath: string | null;
    name: string | undefined;
    hunks: PatchHunk[];
    newNoTrailingNewline: boolean;
  }[] = [];
  const seen = new Set<string>();
  let headers: GitHeaders = {};
  // The file diff whose hunks may still continue (none before the first, none after a `diff` line).
  let current: (typeof files)[number] | undefined;
  let i = 0;
  while (i < lines.length) {
    const line = at(i);
    if (line.startsWith('--- ')) {
      if (!at(i + 1).startsWith('+++ '))
        throw malformed(`malformed patch — "${line}" is not followed by a +++ line`);
      const oldPath = stripDiffPath(line.slice(4));
      const newPath = stripDiffPath(at(i + 1).slice(4));
      const name = newPath ?? oldPath ?? undefined;
      if (oldPath === null && newPath === null)
        throw malformed('malformed patch — both sides are /dev/null');
      const rename = headers.renameFrom !== undefined || headers.renameTo !== undefined;
      if (rename && (headers.renameFrom !== oldPath || headers.renameTo !== newPath))
        throw malformed(`malformed patch — rename headers disagree with "${line}"`, { path: name });
      for (const path of new Set([oldPath, newPath])) {
        if (path === null) continue;
        if (seen.has(path))
          throw new ProjectToolError('patch-path-repeated', `${path} appears twice in the patch`, {
            path,
          });
        seen.add(path);
      }
      headers = {};
      i += 2;
      if (!at(i).startsWith('@@'))
        throw malformed(`malformed patch — no hunks for ${name ?? '(unknown)'}`, { path: name });
      current = { oldPath, newPath, name, hunks: [], newNoTrailingNewline: false };
      files.push(current);
      continue;
    }
    if (line.startsWith('@@')) {
      if (!current) throw malformed(`malformed patch — hunk "${line}" without a file header`);
      i = parseHunk(lines, i, current);
      const file = files.at(-1);
      if (file)
        files[files.length - 1] = { ...file, newNoTrailingNewline: current.newNoTrailingNewline };
      continue;
    }
    if (line.startsWith('diff ')) {
      unconsumed(headers);
      headers = {};
      current = undefined;
    } else if (!gitHeader(line, headers) && current && editLike(line) && !signature(lines, i))
      // After a hunk: a body line its counts did not take, or a stray marker.
      throw malformed(
        `malformed patch — unexpected line "${line}" after hunk ${current.hunks.at(-1)?.header}`,
        {
          path: current.name,
          hunk: current.hunks.at(-1)?.header,
        },
      );
    i += 1;
  }
  unconsumed(headers);
  if (files.length === 0) throw malformed('no file diffs found — expected a standard unified diff');
  return files.map(({ oldPath, newPath, hunks, newNoTrailingNewline }) => ({
    oldPath,
    newPath,
    hunks,
    newNoTrailingNewline,
  }));
}

/** `git format-patch`'s `-- ` signature: nothing edit-like follows it. */
function signature(lines: readonly string[], index: number): boolean {
  return lines[index] === '-- ' && lines.slice(index + 1).every((line) => !editLike(line));
}

/** One hunk at `lines[start]`; its body is exactly its counted lines. Returns the next index. */
function parseHunk(
  lines: readonly string[],
  start: number,
  file: { name: string | undefined; hunks: PatchHunk[]; newNoTrailingNewline: boolean },
): number {
  const header = lines[start] ?? '';
  const detail = { path: file.name, hunk: header };
  const match = HUNK_RE.exec(header);
  if (!match) {
    if (file.hunks.length === 0)
      throw malformed(`malformed patch — no hunks for ${file.name ?? '(unknown)'}`, {
        path: file.name,
      });
    throw malformed(`malformed patch — invalid hunk header "${header}"`, detail);
  }
  const oldCount = match[2] === undefined ? 1 : Number(match[2]);
  const newCount = match[4] === undefined ? 1 : Number(match[4]);
  if (oldCount === 0 && newCount === 0)
    throw malformed(`malformed patch — hunk ${header} has no lines`, detail);
  const oldLines: string[] = [];
  const newLines: string[] = [];
  let lastSide: 'old' | 'new' | 'both' = 'both';
  let i = start + 1;
  const marker = () => {
    // "\ No newline at end of file" — only the NEW side changes output.
    if (lastSide !== 'old') file.newNoTrailingNewline = true;
    i += 1;
  };
  while (oldLines.length < oldCount || newLines.length < newCount) {
    if (i >= lines.length)
      throw malformed(
        `malformed patch — hunk ${header} body does not match its declared counts`,
        detail,
      );
    const body = lines[i] ?? '';
    if (body.startsWith('\\')) {
      marker();
      continue;
    }
    // A blank line is an empty context line models emit.
    const side =
      body === '' ? 'both' : ({ ' ': 'both', '-': 'old', '+': 'new' } as const)[body[0] ?? ''];
    if (side === undefined)
      throw malformed(`malformed patch — unexpected line "${body}" inside hunk ${header}`, detail);
    if (side !== 'new') oldLines.push(body.slice(1));
    if (side !== 'old') newLines.push(body.slice(1));
    if (oldLines.length > oldCount || newLines.length > newCount)
      throw malformed(
        `malformed patch — hunk ${header} body does not match its declared counts`,
        detail,
      );
    lastSide = side;
    i += 1;
  }
  if ((lines[i] ?? '').startsWith('\\')) marker();
  file.hunks.push({ header, oldStart: Number(match[1]), oldLines, newLines });
  return i;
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
 * Plan the writes/deletes a patch produces against the current tree. `read` returns a file's
 * text or null when absent. Fully validated before anything is returned — a failing hunk rejects
 * the WHOLE patch. Differing `---`/`+++` paths rename: the new path is written, then the old one
 * deleted; a rename onto an existing file rejects.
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
      const body = filePatch.hunks.flatMap((hunk) => [...hunk.newLines]).join('\n');
      changes.push({
        path,
        action: 'write',
        content: filePatch.newNoTrailingNewline ? body : `${body}\n`,
      });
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
      if (applyHunks(text, filePatch, filePatch.oldPath) !== '') {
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
