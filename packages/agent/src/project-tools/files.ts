import { projectPath } from '../text.ts';

/** Host file access over absolute paths. Pi-free: shared by the session and `./project-tools`. */
export interface AgentFiles {
  /** UTF-8 text; rejects with `NonTextFileError` for a file that is not (NUL byte, invalid UTF-8). */
  read(path: string): Promise<string>;
  /** Entries carry `${path}/${name}`; resource discovery reports and skips other entries. */
  list(path: string): Promise<readonly { readonly path: string; readonly kind: 'file' | 'dir' }[]>;
  /**
   * Host owns read/transform/write. Workbench retains the read's CAS version. A rejection may say
   * whether the write happened via `mutationOutcome` (`'applied' | 'unknown' | null` = not
   * written), as Workbench's `ProjectFileOperationError` does; without it the outcome is unknown.
   */
  change(path: string, transform: (current: string | null) => string | null): Promise<void>;
}

/** A project: host files plus the absolute root every tool path resolves against. */
export interface Project {
  readonly files: AgentFiles;
  readonly root: string;
}

/** `AgentFiles.read` contract for a file that is not UTF-8 text; `grep` skips such files. */
export class NonTextFileError extends Error {
  override name = 'NonTextFileError';
}

export type ProjectToolErrorCode =
  | 'patch-malformed'
  | 'patch-hunk-mismatch'
  | 'patch-hunk-ambiguous'
  | 'patch-file-missing'
  | 'patch-file-exists'
  | 'patch-new-file-context'
  | 'patch-delete-leftover'
  | 'patch-changed'
  | 'path-missing'
  | 'path-outside-root'
  | 'path-invalid'
  | 'not-a-file'
  | 'not-a-directory'
  | 'glob-pattern-invalid'
  | 'grep-pattern-invalid';

/**
 * Stable failure shape. `path`: the diff's name for `patch-*`, the caller's input for
 * `path-outside-root`/`path-invalid`, the absolute host path otherwise; `hunk`: the verbatim `@@`
 * header; `cause`: the underlying error (host, `RegExp`, minimatch), when there is one.
 */
export class ProjectToolError extends Error {
  override name = 'ProjectToolError';
  readonly code: ProjectToolErrorCode;
  readonly path: string | undefined;
  readonly hunk: string | undefined;
  constructor(
    code: ProjectToolErrorCode,
    message: string,
    detail: { readonly path?: string; readonly hunk?: string; readonly cause?: unknown } = {},
  ) {
    super(message, 'cause' in detail ? { cause: detail.cause } : undefined);
    this.code = code;
    this.path = detail.path;
    this.hunk = detail.hunk;
  }
}

/** `projectPath` (shared with the session tools) with its two failures as stable codes. */
export function resolve(root: string, input: string): string {
  try {
    return projectPath(root, input);
  } catch (error) {
    throw new ProjectToolError(
      input.includes('\0') ? 'path-invalid' : 'path-outside-root',
      error instanceof Error ? error.message : String(error),
      { path: input, cause: error },
    );
  }
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Host-side `read` decoding: NUL byte or invalid UTF-8 → `NonTextFileError` (cause: the decoder's). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new NonTextFileError('Binary file is not supported by text tools');
  try {
    return decoder.decode(bytes);
  } catch (error) {
    throw new NonTextFileError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
}
