import { Minimatch } from 'minimatch';
import {
  type AgentFileEntry,
  NonTextFileError,
  type Project,
  ProjectToolError,
  resolve,
} from './files.ts';

const excluded = new Set(['node_modules', '.git', 'dist']);
const ENTRY_CAP = 2000;
const MATCH_CAP = 500;

/** Project-relative entry; a `link` is listed, never descended (`find`). */
export type ProjectEntry = AgentFileEntry;

export interface GrepMatch {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** The whole line without its `\n` — unbounded; a host caps what it renders. */
  readonly text: string;
}

function relative(root: string, path: string): string {
  return path.slice(root === '/' ? 1 : root.length + 1);
}

/**
 * Depth-first; `node_modules`/`.git`/`dist` skipped by basename; a link listed, not descended
 * (`find`, no loop). Stops at 2000 entries; `capped` only when a further entry exists. A failing
 * listing of `directory` itself is classified (`path-missing`, `not-a-directory`, the host error
 * as `cause`).
 */
async function walk(
  project: Project,
  directory: string,
): Promise<{ entries: AgentFileEntry[]; capped: boolean }> {
  const entries: AgentFileEntry[] = [];
  const pending = [directory];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const listing = await project.files.list(next).catch(async (error: unknown) => {
      if (next !== directory) throw error;
      // Classify a failed listing of the walk's own root; the host's error stays the cause.
      const kind = await lookup(project, directory).catch((failure: unknown) =>
        failure instanceof ProjectToolError && failure.code === 'not-a-directory'
          ? ('file' as const)
          : undefined,
      );
      if (kind === null)
        throw new ProjectToolError('path-missing', `Path does not exist: ${directory}`, {
          path: directory,
          cause: error,
        });
      if (kind === 'file')
        throw new ProjectToolError('not-a-directory', `Not a directory: ${directory}`, {
          path: directory,
          cause: error,
        });
      throw error;
    });
    for (const entry of listing) {
      if (excluded.has(entry.path.split('/').at(-1) ?? '')) continue;
      if (entries.length === ENTRY_CAP) return { entries, capped: true };
      entries.push(entry);
      if (entry.kind === 'dir') pending.push(entry.path);
    }
  }
  return { entries, capped: false };
}

/**
 * Kind of an absolute path under `root` (a final link not followed), or null when absent. A link
 * before the final name is walked through: the host lists through it.
 */
export async function lookup(
  project: Project,
  path: string,
): Promise<AgentFileEntry['kind'] | null> {
  const { files, root } = project;
  if (path === root) return 'dir';
  let directory = root;
  const parts = relative(root, path).split('/');
  for (const [index, name] of parts.entries()) {
    const selected = `${directory === '/' ? '' : directory}/${name}`;
    const entry = (await files.list(directory)).find((candidate) => candidate.path === selected);
    if (!entry) return null;
    if (index === parts.length - 1) return entry.kind;
    if (entry.kind === 'file')
      throw new ProjectToolError('not-a-directory', `Not a directory: ${selected}`, {
        path: selected,
      });
    directory = selected;
  }
  throw new Error(`Invalid file path: ${path}`);
}

/** List `path` (project-relative, default the root) recursively. */
export async function list(
  project: Project,
  path = '.',
): Promise<{ entries: ProjectEntry[]; capped: boolean }> {
  const tree = await walk(project, resolve(project.root, path));
  return {
    entries: tree.entries.map((entry) => ({ ...entry, path: relative(project.root, entry.path) })),
    capped: tree.capped,
  };
}

/**
 * Project-relative file and link paths matching `pattern` — Node's `path.matchesGlob` dialect
 * (same minimatch options) except dot names match `*`, `?`, `**`; case-sensitive.
 */
export async function glob(
  project: Project,
  pattern: string,
): Promise<{ paths: string[]; capped: boolean }> {
  const invalid = (error: unknown) =>
    new ProjectToolError(
      'glob-pattern-invalid',
      `Invalid glob pattern: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  let matcher: Minimatch;
  try {
    matcher = new Minimatch(pattern, {
      dot: true,
      nonegate: true,
      nocomment: true,
      windowsPathsNoEscape: true,
      optimizationLevel: 2,
      platform: 'linux', // only 'win32' changes minimatch; Node passes 'posix' (untyped)
    });
  } catch (error) {
    throw invalid(error);
  }
  const tree = await walk(project, project.root);
  const paths: string[] = [];
  for (const entry of tree.entries) {
    if (entry.kind === 'dir') continue;
    const path = relative(project.root, entry.path);
    let match: boolean;
    try {
      match = matcher.match(path);
    } catch (error) {
      throw invalid(error);
    }
    if (match) paths.push(path);
  }
  return { paths, capped: tree.capped };
}

/**
 * Lines matching a JavaScript regexp in text files under `path` (a file or directory, default the
 * root). Files whose `read` rejects with `NonTextFileError` are skipped. Links met in the walk are
 * skipped, a link named as `path` followed (GNU `grep -r`). `capped`: `'matches'` — a 501st match
 * exists (the walk may also be bounded); `'entries'` — the walk left entries out.
 */
export async function grep(
  project: Project,
  options: { readonly pattern: string; readonly path?: string; readonly ignoreCase?: boolean },
): Promise<{ matches: GrepMatch[]; capped: false | 'entries' | 'matches' }> {
  let pattern: RegExp;
  try {
    pattern = new RegExp(options.pattern, options.ignoreCase ? 'i' : '');
  } catch (error) {
    throw new ProjectToolError(
      'grep-pattern-invalid',
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }
  const base = resolve(project.root, options.path || '.');
  let kind = await lookup(project, base);
  // A named link is followed: a directory when the host lists through it.
  if (kind === 'link')
    kind = await project.files.list(base).then(
      () => 'dir' as const,
      () => 'file' as const,
    );
  if (kind === null)
    throw new ProjectToolError('path-missing', `Search path does not exist: ${base}`, {
      path: base,
    });
  let selected = [base];
  let capped = false;
  if (kind === 'dir') {
    const tree = await walk(project, base);
    selected = tree.entries.filter((entry) => entry.kind === 'file').map((entry) => entry.path);
    capped = tree.capped;
  }
  const matches: GrepMatch[] = [];
  for (const name of selected) {
    let text: string;
    try {
      text = await project.files.read(name);
    } catch (error) {
      if (error instanceof NonTextFileError) continue;
      throw error;
    }
    for (const [index, line] of text.split('\n').entries()) {
      if (!pattern.test(line)) continue;
      if (matches.length === MATCH_CAP) return { matches, capped: 'matches' };
      matches.push({ path: relative(project.root, name), line: index + 1, text: line });
    }
  }
  return { matches, capped: capped ? 'entries' : false };
}
