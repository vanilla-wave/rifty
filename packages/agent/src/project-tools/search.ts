import { Minimatch } from 'minimatch';
import { projectPath } from '../text.ts';
import { type AgentFiles, NonTextFileError, type Project, ProjectToolError } from './files.ts';

const excluded = new Set(['node_modules', '.git', 'dist']);
const ENTRY_CAP = 2000;
const MATCH_CAP = 500;

/** Project-relative entry. */
export interface ProjectEntry {
  readonly path: string;
  readonly kind: 'file' | 'dir';
}

export interface GrepMatch {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** The line without its `\n`. */
  readonly text: string;
}

function relative(root: string, path: string): string {
  return path.slice(root === '/' ? 1 : root.length + 1);
}

/** Depth-first; `node_modules`/`.git`/`dist` skipped by basename; stops at 2000 entries. */
async function walk(
  files: AgentFiles,
  directory: string,
): Promise<{ entries: { path: string; kind: 'file' | 'dir' }[]; capped: boolean }> {
  const entries: { path: string; kind: 'file' | 'dir' }[] = [];
  const pending = [directory];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const entry of await files.list(next)) {
      if (excluded.has(entry.path.split('/').at(-1) ?? '')) continue;
      entries.push({ path: entry.path, kind: entry.kind });
      if (entry.kind === 'dir') pending.push(entry.path);
      if (entries.length >= ENTRY_CAP) return { entries, capped: true };
    }
  }
  return { entries, capped: false };
}

/** Kind of an absolute path under `root`, or null when absent. */
export async function lookup(project: Project, path: string): Promise<'file' | 'dir' | null> {
  const { files, root } = project;
  if (path === root) return 'dir';
  let directory = root;
  const parts = relative(root, path).split('/');
  for (const [index, name] of parts.entries()) {
    const selected = `${directory === '/' ? '' : directory}/${name}`;
    const entry = (await files.list(directory)).find((candidate) => candidate.path === selected);
    if (!entry) return null;
    if (index === parts.length - 1) return entry.kind;
    if (entry.kind !== 'dir')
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
  const tree = await walk(project.files, projectPath(project.root, path));
  return {
    entries: tree.entries.map((entry) => ({
      path: relative(project.root, entry.path),
      kind: entry.kind,
    })),
    capped: tree.capped,
  };
}

/**
 * Project-relative file paths matching `pattern` — Node's `path.matchesGlob` dialect (same
 * minimatch options) except dot names match `*`, `?`, `**`; case-sensitive.
 */
export async function glob(
  project: Project,
  pattern: string,
): Promise<{ paths: string[]; capped: boolean }> {
  const matcher = new Minimatch(pattern, {
    dot: true,
    nonegate: true,
    nocomment: true,
    windowsPathsNoEscape: true,
    optimizationLevel: 2,
    platform: 'linux', // only 'win32' changes minimatch; Node passes 'posix' (untyped)
  });
  const tree = await walk(project.files, project.root);
  return {
    paths: tree.entries
      .filter((entry) => entry.kind === 'file')
      .map((entry) => relative(project.root, entry.path))
      .filter((path) => matcher.match(path)),
    capped: tree.capped,
  };
}

/**
 * Lines matching a JavaScript regexp in text files under `path` (a file or directory, default the
 * root). Files whose `read` rejects with `NonTextFileError` are skipped. `capped`: the 2000-entry
 * walk or the 500-match bound stopped the search.
 */
export async function grep(
  project: Project,
  options: { readonly pattern: string; readonly path?: string; readonly ignoreCase?: boolean },
): Promise<{ matches: GrepMatch[]; capped: false | 'entries' | 'matches' }> {
  const pattern = new RegExp(options.pattern, options.ignoreCase ? 'i' : '');
  const base = projectPath(project.root, options.path || '.');
  const kind = await lookup(project, base);
  if (kind === null)
    throw new ProjectToolError('path-missing', `Search path does not exist: ${base}`, {
      path: base,
    });
  let selected = [base];
  let capped = false;
  if (kind === 'dir') {
    const tree = await walk(project.files, base);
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
      matches.push({ path: relative(project.root, name), line: index + 1, text: line });
      if (matches.length === MATCH_CAP) return { matches, capped: 'matches' };
    }
  }
  return { matches, capped: capped ? 'entries' : false };
}
