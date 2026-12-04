import { NotImplementedError } from '@riftydev/io';
import { ProjectToolError } from './files.ts';

/**
 * Unified-diff engine behind `apply_patch` — main's (ADR-0424) with four gates (ADR-0582 §3):
 * `copy` throws, a rename onto an existing file rejects, a file in two diffs rejects, and one file
 * spelled two ways on `---`/`+++` is one edit (paths compared canonically); and no hunk lost or
 * misapplied, no miscounted edit dropped — such a patch rejects whole (`readPatch`). Otherwise:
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
 * A diff command: `diff --git` opens a git header (allow-listed lines up to `---`); another
 * (`diff -u a b`, hg's `diff -r x -r y f`, or prose like it) only ends the previous file's hunks.
 */
const DIFF_COMMAND = /^diff -\S/;
/** Reads as hunk body: never a git header line. */
const EDIT_LIKE = /^[-+ \\]/;
/** An edit: a deletion or an addition. */
const EDIT = /^[-+]/;
/** `git format-patch`'s signature (its space possibly trimmed) then git's version: a trailer. */
const SIGNATURE = /^-- ?\r?$/;
/** Reads as an edit in a git header: `-`, `+`, `\`, or a leading space with content. */
const HEADER_EDIT = /^(?:[-+\\]| [ \t]*\S)/;
/** Reads as hunk body other than an edit: context, a marker, an empty line. */
const BODY_LIKE = /^(?:[ \\]|\r?$)/;
const GIT_VERSION = /^\d+\.\d+(?:\.[\w-]+)*(?: \([^)]*\))?\r?$/;

/** What each input line of a patch is (`patchLineRoles`); every line gets exactly one. */
export type PatchLineRole =
  | 'prose'
  | 'header'
  | 'file-header'
  | 'hunk-header'
  | 'body'
  | 'marker'
  | 'signature';

/** The git header lines of one file diff that change what it does. */
interface GitHeader {
  renameFrom?: { path: string; line: string };
  renameTo?: { path: string; line: string };
  created?: string;
  deleted?: string;
  mode?: boolean;
}

/** Records a git header line; false for a line that is no header (prose, skipped). */
function gitHeaderLine(
  line: string,
  header: GitHeader,
  canonical: (path: string) => string,
): boolean {
  const rename = /^rename (from|old|to|new) (.*?)\r?$/.exec(line);
  if (/^(?:index|similarity index|dissimilarity index) /.test(line)) return true;
  if (/^copy (?:from|to) /.test(line)) throw new NotImplementedError('agent.apply_patch.copy');
  if (/^(?:old|new) mode /.test(line)) header.mode = true;
  else if (line.startsWith('new file mode ')) header.created = line;
  else if (line.startsWith('deleted file mode ')) header.deleted = line;
  else if (rename) {
    const named = { path: canonical(diffPath(rename[2] ?? '')), line };
    if (rename[1] === 'from' || rename[1] === 'old') header.renameFrom = named;
    else header.renameTo = named;
  } else return false;
  return true;
}

function pairAt(lines: readonly string[], at: number): boolean {
  return (lines[at] ?? '').startsWith('--- ') && (lines[at + 1] ?? '').startsWith('+++ ');
}

/** From `at`, the first `---`/`+++` pair, `diff --git` line or `@@` line (or the end). */
function nextAnchor(lines: readonly string[], at: number): number {
  let k = at;
  while (k < lines.length) {
    const line = lines[k] ?? '';
    if (pairAt(lines, k) || line.startsWith('diff --git ') || line.startsWith('@@')) break;
    k += 1;
  }
  return k;
}

/** `-- ` (or `--`) then git's version: `git format-patch`'s signature. */
function signatureAt(lines: readonly string[], at: number): boolean {
  return SIGNATURE.test(lines[at] ?? '') && GIT_VERSION.test(lines[at + 1] ?? '');
}

/** A git header no `---`/`+++` pair followed: the change it names would be lost. */
function headerOnly(header: GitHeader): void {
  if (header.renameFrom || header.renameTo)
    throw new NotImplementedError('agent.apply_patch.rename');
  if (header.created || header.deleted)
    throw new NotImplementedError('agent.apply_patch.empty-file');
  if (header.mode) throw new NotImplementedError('agent.apply_patch.mode');
}

function contradiction(
  header: GitHeader,
  line: string,
  oldPath: string | null,
  newPath: string | null,
  canonical: (path: string) => string,
): void {
  const differs = (named: { path: string } | undefined, path: string | null) =>
    named !== undefined && (path === null || named.path !== canonical(path));
  const against =
    (differs(header.renameFrom, oldPath) && header.renameFrom?.line) ||
    (differs(header.renameTo, newPath) && header.renameTo?.line) ||
    (oldPath !== null && header.created) ||
    (newPath !== null && header.deleted);
  if (against)
    throw malformed(`malformed patch — "${line}" contradicts "${against}"`, {
      path: newPath ?? oldPath ?? undefined,
    });
}

interface FileBuilder {
  readonly oldPath: string | null;
  readonly newPath: string | null;
  readonly hunks: PatchHunk[];
  newNoTrailingNewline: boolean;
}

/**
 * The one reader (ADR-0582 §3): gives every line a role and rejects the whole patch rather than
 * lose or misapply a hunk. (1) Every `@@` line is a hunk of a file whose header was read; the hunks
 * of one file follow one another directly. (2) A body is exactly its counts, read as main read it;
 * the lines after it that read as body (space, `-`, `+`, `\`, empty) must hold no edit (`-`/`+`,
 * no signature), and no `@@` may follow them. (3) A git header (`diff --git` to `---`) admits only
 * what the engine implements in its own lines; it keeps the next `---`/`+++` pair (checked
 * against it) if that comes before the next `diff --git`, `@@` line or the end — prose between is
 * skipped, an edit-like line rejects — and otherwise what it names throws. (4) Everything else is
 * prose. Throws in patch order: main's errors and the gates (copy before repeat, at each file
 * header) where main raised them.
 */
function readPatch(
  patch: string,
  canonical: (path: string) => string,
): { files: FilePatch[]; roles: PatchLineRole[] } {
  const lines = patch.split('\n');
  if (lines.some((line) => /^(?:GIT binary patch|Binary files .+ differ)\r?$/.test(line)))
    throw new NotImplementedError('agent.apply_patch.binary');
  const roles: PatchLineRole[] = lines.map(() => 'prose');
  const files: FileBuilder[] = [];
  const seen = new Set<string>();
  // Paths named by `copy from`/`copy to` prose (outside a git header), as main read them; dropped
  // at each `diff --git` line and file header, so they apply only to the file diff right after.
  let copyFrom = new Set<string>();
  let copyTo = new Set<string>();
  let zone: 'prose' | 'header' | 'hunks' = 'prose';
  // 'hunks' lasts while the lines after a hunk's counted body read as body (space, `\`, empty);
  // `clean` — nothing since the body: the next `@@` continues the file only then.
  let clean = false;
  let header: GitHeader = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const file = files.at(-1);
    if (line.startsWith('--- ')) {
      const oldPath = stripDiffPath(line.slice(4));
      const plusLine = lines[i + 1] ?? '';
      if (!plusLine.startsWith('+++ ')) {
        throw malformed(`malformed patch — "${line}" is not followed by a +++ line`);
      }
      const newPath = stripDiffPath(plusLine.slice(4));
      if (oldPath === null && newPath === null) {
        throw malformed('malformed patch — both sides are /dev/null');
      }
      contradiction(header, line, oldPath, newPath, canonical);
      // A copy that names this rename-shaped diff: main wrote the new path and deleted the source.
      // A copy line naming other paths, or before a diff of one path, is prose.
      const renameShaped =
        oldPath !== null && newPath !== null && canonical(oldPath) !== canonical(newPath);
      // Either spelling: under `git diff --no-prefix` a directory `a/` or `b/` is a real path.
      const names = (raw: string, path: string | null, copied: Set<string>) =>
        path !== null &&
        (copied.has(canonical(path)) || copied.has(canonical(diffPath(raw.replace(/\r$/, '')))));
      const named =
        names(line.slice(4), oldPath, copyFrom) || names(plusLine.slice(4), newPath, copyTo);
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
      if (!HUNK_RE.test(lines[i + 2] ?? '')) {
        throw malformed(`malformed patch — no hunks for ${newPath ?? oldPath ?? '(unknown)'}`, {
          path: newPath ?? oldPath ?? undefined,
        });
      }
      roles[i] = 'file-header';
      roles[i + 1] = 'file-header';
      files.push({ oldPath, newPath, hunks: [], newNoTrailingNewline: false });
      zone = 'hunks';
      clean = true;
      header = {};
      i += 2;
      continue;
    }
    // In a git header, a non-git `diff -…` line is prose like any other (see below).
    if (DIFF_COMMAND.test(line) && !(zone === 'header' && !line.startsWith('diff --git '))) {
      if (zone === 'header') headerOnly(header);
      const git = line.startsWith('diff --git ');
      if (git) {
        copyFrom = new Set();
        copyTo = new Set();
      }
      roles[i] = git ? 'header' : 'prose';
      zone = git ? 'header' : 'prose';
      header = {};
      i += 1;
      continue;
    }
    if (line.startsWith('@@')) {
      const path = file?.newPath ?? file?.oldPath ?? undefined;
      if (!HUNK_RE.test(line))
        throw malformed(`malformed patch — invalid hunk header "${line}"`, { path, hunk: line });
      if (zone === 'hunks' && clean && file) {
        i = readHunk(lines, i, file, roles);
        continue;
      }
      if (zone === 'header') headerOnly(header);
      throw malformed(
        `malformed patch — hunk "${line}" has no file header (--- / +++) right before it; the hunks of one file follow one another directly`,
        { hunk: line },
      );
    }
    const signature = signatureAt(lines, i);
    if (zone === 'header') {
      // The header's own lines: the allow-listed lines right after `diff --git`.
      if (!signature && !EDIT_LIKE.test(line) && gitHeaderLine(line, header, canonical)) {
        roles[i] = 'header';
        i += 1;
        continue;
      }
      // The first other line ends them. Header-only is decided by what comes next: the next ---/+++ pair (checked against the
      // header at the file header), or a `diff --git` line, an `@@` line or the end.
      const anchor = nextAnchor(lines, i);
      if (pairAt(lines, anchor)) {
        // Between the header and its pair: prose is skipped, a line that reads as an edit rejects.
        for (let k = i; k < anchor; k += 1) {
          const between = lines[k] ?? '';
          if (signatureAt(lines, k)) k += 1;
          else if (HEADER_EDIT.test(between))
            throw malformed(`malformed patch — "${between}" is not a git header line`);
        }
        i = anchor;
        continue;
      }
      headerOnly(header);
      zone = 'prose';
      continue;
    }
    if (zone === 'hunks') {
      // The lines after a hunk's counted body that read as body: an edit among them is one its
      // counts did not take; the first other line ends them.
      const hunk = file?.hunks.at(-1)?.header;
      if (EDIT.test(line) && !signature)
        throw malformed(
          `malformed patch — line "${line}" after hunk ${hunk} is outside its declared counts: fix the counts if it belongs to the hunk, or remove it`,
          { path: file?.newPath ?? file?.oldPath ?? undefined, hunk },
        );
      clean = false;
      if (!BODY_LIKE.test(line)) zone = 'prose';
    }
    if (signature) {
      roles[i] = 'signature';
      roles[i + 1] = 'signature';
      zone = 'prose';
      i += 2;
      continue;
    }
    const copy = /^copy (from|to) (.*?)\r?$/.exec(line);
    if (copy) {
      // git quotes unusual names; a line that does not unquote is prose.
      let path = copy[2] ?? '';
      try {
        path = diffPath(path);
      } catch {}
      (copy[1] === 'from' ? copyFrom : copyTo).add(canonical(path));
    }
    i += 1;
  }
  if (zone === 'header') headerOnly(header);
  if (files.length === 0) {
    throw malformed('no file diffs found — expected a standard unified diff');
  }
  return {
    files: files.map(({ oldPath, newPath, hunks, newNoTrailingNewline }) => ({
      oldPath,
      newPath,
      hunks,
      newNoTrailingNewline,
    })),
    roles,
  };
}

/** One hunk at `lines[start]`, read as main read it (body, then one optional marker). */
function readHunk(
  lines: readonly string[],
  start: number,
  file: FileBuilder,
  roles: PatchLineRole[],
): number {
  const header = lines[start] ?? '';
  const match = HUNK_RE.exec(header);
  if (!match) throw new Error('unreachable: readHunk without a hunk header');
  const path = file.newPath ?? file.oldPath ?? undefined;
  const oldStart = Number(match[1]);
  const oldCount = match[2] === undefined ? 1 : Number(match[2]);
  const newCount = match[4] === undefined ? 1 : Number(match[4]);
  roles[start] = 'hunk-header';
  let i = start + 1;
  const oldLines: string[] = [];
  const newLines: string[] = [];
  let lastSide: 'old' | 'new' | 'both' = 'both';
  while (i < lines.length && (oldLines.length < oldCount || newLines.length < newCount)) {
    const body = lines[i] ?? '';
    roles[i] = 'body';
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
      if (lastSide !== 'old') file.newNoTrailingNewline = true;
      roles[i] = 'marker';
    } else if (body === '') {
      // Tolerate a blank line models emit for an empty context line.
      oldLines.push('');
      newLines.push('');
      lastSide = 'both';
    } else {
      throw malformed(`malformed patch — unexpected line "${body}" inside hunk ${header}`, {
        path,
        hunk: header,
      });
    }
    i += 1;
  }
  // Trailing no-newline marker after the last counted line.
  if (i < lines.length && (lines[i] ?? '').startsWith('\\')) {
    if (lastSide !== 'old') file.newNoTrailingNewline = true;
    roles[i] = 'marker';
    i += 1;
  }
  if (oldLines.length !== oldCount || newLines.length !== newCount) {
    throw malformed(`malformed patch — hunk ${header} body does not match its declared counts`, {
      path,
      hunk: header,
    });
  }
  file.hunks.push({ header, oldStart, oldLines, newLines });
  return i;
}

/**
 * Parse a unified diff into per-file patches. Throws on malformed input, on an `@@` line that is no
 * hunk of a file whose header was read, on an edit after a hunk its counts did not take, on a git
 * header the engine does not implement, and at the gates — in patch order (`readPatch`).
 */
export function parseUnifiedPatch(
  patch: string,
  canonical: (path: string) => string = canonicalPatchPath,
): FilePatch[] {
  return readPatch(patch, canonical).files;
}

/** Every line's role in a patch the reader accepts; throws as `parseUnifiedPatch` does. */
export function patchLineRoles(patch: string): PatchLineRole[] {
  return readPatch(patch, canonicalPatchPath).roles;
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
 * returns a file's text or null when absent. Every hunk in the patch is
 * matched before anything is returned (where it lands: ADR-0582 §3 known
 * limitations). `canonical` keys a path: two spellings of one file must map
 * to one key.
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
