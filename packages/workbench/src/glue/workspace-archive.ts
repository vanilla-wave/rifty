import type { FsSync } from '@riftydev/vfs';
import { dirname, joinPath, normalizePath } from '@riftydev/vfs';
import { base64ToBytes, bytesToBase64 } from './base64.ts';
import { isInstallStampPath } from './install-stamp.ts';
import { SNAPSHOT_EXCLUDE_DIRS } from './vfs-snapshot-port.ts';

export interface WorkspaceArchiveFile {
  readonly path: string;
  readonly encoding: 'base64';
  readonly content: string;
}

export interface WorkspaceArchiveLink {
  readonly path: string;
  /** Verbatim (ADR-0596). */
  readonly target: string;
}

/**
 * v2 (ADR-0596) adds `links` and `modes`; a tree with neither (every mode the default) is
 * written as v1, which a v1 reader reads exactly. A v1 reader refuses v2 by its version.
 */
export interface WorkspaceArchive {
  readonly version: 1 | 2;
  readonly root: string;
  readonly files: readonly WorkspaceArchiveFile[];
  /** Explicit directories, including empty ones; omitted by legacy exports. */
  readonly directories?: readonly string[];
  /** v2: symbolic links, never followed. */
  readonly links?: readonly WorkspaceArchiveLink[];
  /** v2: permission bits of each file/directory whose mode is not 0o644/0o755. */
  readonly modes?: Readonly<Record<string, number>>;
}

export type WorkspaceArchiveFs = Pick<
  FsSync,
  | 'existsSync'
  | 'readdirSync'
  | 'readFileBytesSync'
  | 'writeFileSync'
  | 'mkdirSync'
  | 'rmSync'
  | 'lstatSync'
  | 'readlinkSync'
  | 'symlinkSync'
  | 'chmodSync'
>;

const DEFAULT_FILE_MODE = 0o644;
const DEFAULT_DIR_MODE = 0o755;

export interface ExportWorkspaceArchiveOptions {
  readonly exclude?: readonly string[];
  readonly includeDirectories?: boolean;
}

export interface ImportWorkspaceArchiveOptions {
  readonly root?: string;
  readonly replace?: boolean;
  /**
   * Apply the archive's root-RELATIVE files under `root` even when it differs
   * from `archive.root` (ADR-0165): a dep snapshot baked at one root (e.g.
   * `/workspace/node_modules`) restores into the active project root
   * (`/scratch` or `/projects/<id>/node_modules`). Off by default so the
   * user-facing import keeps the same-root safety guard.
   */
  readonly rebase?: boolean;
}

export interface PreparedWorkspaceArchiveImport {
  readonly root: string;
  apply(): void;
}

function relativePath(root: string, path: string): string {
  if (path === root) return '';
  if (!path.startsWith(`${root}/`)) throw new Error(`Path "${path}" is outside "${root}"`);
  return path.slice(root.length + 1);
}

function assertSafeRelativePath(path: string): void {
  if (path.startsWith('/') || path === '' || path.split('/').includes('..')) {
    throw new Error(`Unsafe archive path "${path}"`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertArchive(value: unknown): asserts value is WorkspaceArchive {
  if (!isRecord(value)) throw new Error('Workspace archive must be an object');
  if (value.version !== 1 && value.version !== 2)
    throw new Error(`Unsupported workspace archive version ${value.version}`);
  if (value.version === 1 && (value.links !== undefined || value.modes !== undefined))
    throw new Error('Workspace archive v1 carries no links or modes');
  if (
    value.links !== undefined &&
    (!Array.isArray(value.links) ||
      value.links.some(
        (link) =>
          !isRecord(link) ||
          typeof link.path !== 'string' ||
          typeof link.target !== 'string' ||
          link.target === '' ||
          link.target.includes('\0'),
      ))
  ) {
    throw new Error('Workspace archive links must be {path, target} strings');
  }
  if (
    value.modes !== undefined &&
    (!isRecord(value.modes) ||
      Object.values(value.modes).some(
        (mode) => !Number.isInteger(mode) || (mode as number) < 0 || (mode as number) > 0o7777,
      ))
  ) {
    throw new Error('Workspace archive modes must map paths to permission bits');
  }
  if (typeof value.root !== 'string') throw new Error('Workspace archive root must be a string');
  if (!Array.isArray(value.files)) throw new Error('Workspace archive files must be an array');
  if (
    value.directories !== undefined &&
    (!Array.isArray(value.directories) ||
      value.directories.some((path) => typeof path !== 'string'))
  ) {
    throw new Error('Workspace archive directories must be an array of strings');
  }
  for (const [index, file] of value.files.entries()) {
    if (!isRecord(file)) throw new Error(`Workspace archive file ${index} must be an object`);
    if (typeof file.path !== 'string') {
      throw new Error(`Workspace archive file ${index} path must be a string`);
    }
    if (file.encoding !== 'base64') {
      throw new Error(`Workspace archive file ${index} encoding must be base64`);
    }
    if (typeof file.content !== 'string') {
      throw new Error(`Workspace archive file ${index} content must be a string`);
    }
  }
}

type ExportFs = Pick<
  WorkspaceArchiveFs,
  'readdirSync' | 'readFileBytesSync' | 'lstatSync' | 'readlinkSync'
>;

export function exportWorkspaceArchive(
  fs: ExportFs,
  root: string,
  options: ExportWorkspaceArchiveOptions = {},
): string {
  return JSON.stringify(buildWorkspaceArchive(fs, root, options));
}

/** Object-form export — dep snapshots (ADR-0135) embed the archive directly. */
export function buildWorkspaceArchive(
  fs: ExportFs,
  root: string,
  options: ExportWorkspaceArchiveOptions = {},
): WorkspaceArchive {
  const normalizedRoot = normalizePath(root);
  const exclude = new Set(options.exclude ?? SNAPSHOT_EXCLUDE_DIRS);
  const files: WorkspaceArchiveFile[] = [];
  const directories: string[] = [];
  const links: WorkspaceArchiveLink[] = [];
  const modes: Record<string, number> = Object.create(null);
  const keepMode = (path: string, fallback: number): void => {
    const mode = fs.lstatSync(path).mode ?? fallback;
    if (mode !== fallback) modes[relativePath(normalizedRoot, path)] = mode;
  };

  const walk = (dir: string): void => {
    const children = fs.readdirSync(dir);
    const sorted = [...children].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of sorted) {
      const path = joinPath(dir, child.name);
      // A corrupt marker may be a directory. Omit the whole authority-owned
      // namespace before descending, not only a marker-shaped file.
      if (isInstallStampPath(path)) continue;
      // A link is stored, never followed (a dir link may loop): `cp -r` keeps it a link.
      if (child.isSymbolicLink === true) {
        if (!exclude.has(child.name))
          links.push({ path: relativePath(normalizedRoot, path), target: fs.readlinkSync(path) });
        continue;
      }
      if (child.isDirectory) {
        if (!exclude.has(child.name)) {
          if (options.includeDirectories) directories.push(relativePath(normalizedRoot, path));
          keepMode(path, DEFAULT_DIR_MODE);
          walk(path);
        }
        continue;
      }
      keepMode(path, DEFAULT_FILE_MODE);
      // Install claims are owner authority state, never portable project or
      // dependency bytes (ADR-0261). The absolute walk path also catches a
      // top-level marker when `root` itself is a node_modules directory.
      files.push({
        path: relativePath(normalizedRoot, path),
        encoding: 'base64',
        content: bytesToBase64(fs.readFileBytesSync(path)),
      });
    }
  };

  keepMode(normalizedRoot, DEFAULT_DIR_MODE);
  walk(normalizedRoot);
  const v2 = links.length > 0 || Object.keys(modes).length > 0;
  return {
    version: v2 ? 2 : 1,
    root: normalizedRoot,
    files,
    ...(options.includeDirectories ? { directories } : {}),
    ...(v2 ? { links, modes } : {}),
  };
}

export function importWorkspaceArchive(
  fs: WorkspaceArchiveFs,
  archiveJson: string,
  options: ImportWorkspaceArchiveOptions = {},
): void {
  prepareWorkspaceArchiveImport(fs, JSON.parse(archiveJson) as unknown, options).apply();
}

/** Object-form import — dep snapshots (ADR-0135) embed the archive directly. */
export function applyWorkspaceArchive(
  fs: WorkspaceArchiveFs,
  archive: WorkspaceArchive,
  options: ImportWorkspaceArchiveOptions = {},
): void {
  prepareWorkspaceArchiveImport(fs, archive, options).apply();
}

export interface DecodedWorkspaceArchive {
  readonly root: string;
  /** `mode`: the archive's (v2), absent for v1 (which states none). */
  readonly files: readonly {
    readonly target: string;
    readonly content: Uint8Array;
    readonly mode?: number;
  }[];
  readonly directories: readonly { readonly target: string; readonly mode?: number }[];
  readonly links: readonly { readonly target: string; readonly link: string }[];
  /** The root directory's mode, when the archive states one (v2, not the default). */
  readonly rootMode?: number;
}

/** One path/namespace/decode boundary for replacement and entry-overlay imports. */
export function decodeWorkspaceArchive(
  archive: unknown,
  options: ImportWorkspaceArchiveOptions = {},
): DecodedWorkspaceArchive {
  assertArchive(archive);
  const root = normalizePath(options.root ?? archive.root);
  const archiveRoot = normalizePath(archive.root);
  // Files are stored root-relative (see relativePath above), so applying them at
  // a different `root` is safe — `rebase` opts into that re-root (dep snapshots,
  // ADR-0165). Without it, the same-root guard stays (user-facing import).
  if (!options.rebase && archiveRoot !== root) {
    throw new Error(`Archive root mismatch: expected ${root}, got ${archiveRoot}`);
  }
  if (root === '/') throw new Error('Refusing to import a workspace archive at /');

  const targetFor = (path: string): string => {
    assertSafeRelativePath(path);
    const target = joinPath(root, path);
    if (isInstallStampPath(target)) {
      throw new Error(`Workspace archive contains reserved install-stamp claim "${path}"`);
    }
    if (!options.rebase && path.split('/').includes('node_modules')) {
      throw new Error(`Workspace archive contains derived node_modules path "${path}"`);
    }
    if (!target.startsWith(`${root}/`)) throw new Error(`Archive path escaped root: ${path}`);
    return target;
  };
  const modes = archive.modes ?? {};
  // v2 states every mode (absent = default); v1 states none.
  const modeOf = (path: string, fallback: number) =>
    archive.version === 1
      ? {}
      : { mode: Object.hasOwn(modes, path) ? (modes[path] as number) : fallback };
  const decoded = archive.files.map((file) => ({
    path: file.path,
    target: targetFor(file.path),
    content: base64ToBytes(file.content),
    ...modeOf(file.path, DEFAULT_FILE_MODE),
  }));
  const directoryPaths = new Set(archive.directories ?? []);
  const filePaths = new Set(archive.files.map((file) => file.path));
  // `''` is the root's own mode: applied to the root, never created as an entry.
  for (const path of Object.keys(modes)) {
    if (path !== '' && !filePaths.has(path)) directoryPaths.add(path);
  }
  const directories = [...directoryPaths].map((path) => ({
    path,
    target: targetFor(path),
    ...modeOf(path, DEFAULT_DIR_MODE),
  }));
  const links = (archive.links ?? []).map((entry) => ({
    path: entry.path,
    target: targetFor(entry.path),
    link: entry.target,
  }));
  const linkTargets = new Set(links.map((entry) => entry.target));

  const archivePathByTarget = new Map<string, string>();
  for (const file of [...decoded, ...directories, ...links]) {
    const priorPath = archivePathByTarget.get(file.target);
    if (priorPath !== undefined) {
      throw new Error(
        `Workspace archive target collision: "${priorPath}" and "${file.path}" map to ${file.target}`,
      );
    }
    archivePathByTarget.set(file.target, file.path);
  }
  const fileTargets = new Set(decoded.map((file) => file.target));
  for (const file of [...decoded, ...directories, ...links]) {
    let parent = dirname(file.target);
    while (parent !== root) {
      const parentArchivePath = archivePathByTarget.get(parent);
      // An entry below a link would be written through it, outside the tree it names.
      if (parentArchivePath !== undefined && (fileTargets.has(parent) || linkTargets.has(parent))) {
        throw new Error(
          `Workspace archive target collision: ${linkTargets.has(parent) ? 'link' : 'file'} "${parentArchivePath}" is an ancestor of "${file.path}"`,
        );
      }
      const next = dirname(parent);
      if (next === parent) break;
      parent = next;
    }
  }

  const rootMode = Object.hasOwn(modes, '') ? { rootMode: modes[''] as number } : {};
  return { root, files: decoded, directories, links, ...rootMode };
}

export function prepareWorkspaceArchiveImport(
  fs: WorkspaceArchiveFs,
  archive: unknown,
  options: ImportWorkspaceArchiveOptions = {},
): PreparedWorkspaceArchiveImport {
  const {
    root,
    files: decoded,
    directories,
    links,
    rootMode,
  } = decodeWorkspaceArchive(archive, options);
  return {
    root,
    apply() {
      if (options.replace ?? true) {
        fs.rmSync(root, { recursive: true, force: true });
      }
      fs.mkdirSync(root, { recursive: true });

      // One mkdir per distinct dirname, not per file (#256 mkdir-dedup):
      // OpfsFsSync persists every mkdirSync call, so per-file mkdirs drained
      // ~2 FIFO ops per file on a big-tree restore. First-seen tracking is
      // scoped to THIS apply() — prepare-scoped state would poison a re-apply.
      const mkdirDone = new Set<string>();
      for (const file of decoded) {
        const target = file.target;
        const dir = dirname(target);
        if (!mkdirDone.has(dir)) {
          mkdirDone.add(dir);
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(target, file.content);
      }
      for (const dir of directories) {
        if (!mkdirDone.has(dir.target)) {
          mkdirDone.add(dir.target);
          fs.mkdirSync(dir.target, { recursive: true });
        }
      }
      // Links last: no write above runs through one. An existing entry is replaced, as tar does.
      for (const entry of links) {
        const dir = dirname(entry.target);
        if (!mkdirDone.has(dir)) {
          mkdirDone.add(dir);
          fs.mkdirSync(dir, { recursive: true });
        }
        fs.rmSync(entry.target, { recursive: true, force: true });
        fs.symlinkSync(entry.link, entry.target);
      }
      // After the writes: a write keeps an existing file's mode (open(2)).
      for (const entry of [...decoded, ...directories].sort(
        (left, right) => right.target.length - left.target.length,
      )) {
        if (entry.mode !== undefined && fs.lstatSync(entry.target).mode !== entry.mode)
          fs.chmodSync(entry.target, entry.mode);
      }
      if (rootMode !== undefined) fs.chmodSync(root, rootMode);
    },
  };
}
