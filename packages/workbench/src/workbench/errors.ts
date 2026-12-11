import type { ProcessExit } from '@riftydev/shell';

export class WorkbenchOriginOccupiedError extends Error {
  constructor() {
    super("WorkbenchOriginOccupiedError: another page holds this origin's Workbench");
    this.name = 'WorkbenchOriginOccupiedError';
  }
}

export class ProjectBusyError extends Error {
  constructor(scope: string) {
    super(`ProjectBusyError: ${scope} already has an active run`);
    this.name = 'ProjectBusyError';
  }
}

export class ClosedHandleError extends Error {
  constructor(scope: string, cause?: unknown) {
    super(`ClosedHandleError: ${scope} is closed`);
    this.name = 'ClosedHandleError';
    this.cause = cause;
  }
}

export class ProjectDefinitionMismatchError extends Error {
  constructor(id: string) {
    super(
      `ProjectDefinitionMismatchError: project ${JSON.stringify(id)} has a different definition than the one it was saved with (its starter files or dependencies changed, e.g. a new default Vite version). Its saved files are kept; deleting the project, or resetting it to the new definition where the host offers Reset (the playground does), discards them.`,
    );
    this.name = 'ProjectDefinitionMismatchError';
  }
}

function snapshotConflictPaths(value: unknown): readonly string[] {
  const invalid = (): never => {
    throw new TypeError('Invalid snapshot application conflicting paths');
  };
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return invalid();
  if (Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  const paths: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const property = Object.getOwnPropertyDescriptor(value, String(index));
    if (property === undefined || !property.enumerable || !('value' in property)) return invalid();
    const path: unknown = property.value;
    if (
      typeof path !== 'string' ||
      !path.startsWith('/') ||
      path === '/' ||
      path.includes('\0') ||
      path
        .slice(1)
        .split('/')
        .some((segment) => segment === '' || segment === '.' || segment === '..')
    )
      return invalid();
    paths.push(path);
  }
  return Object.freeze([...new Set(paths)].sort());
}

export class SnapshotApplicationConflictError extends Error {
  readonly conflictingPaths: readonly string[];

  constructor(conflictingPaths: readonly string[]) {
    const paths = snapshotConflictPaths(conflictingPaths);
    super(`SnapshotApplicationConflictError: conflicting project paths ${paths.join(', ')}`);
    this.name = 'SnapshotApplicationConflictError';
    this.conflictingPaths = paths;
  }
}

export class ProjectRunExitedBeforeReadyError extends Error {
  readonly exit: ProcessExit;

  constructor(exit: ProcessExit) {
    super(
      `Project run exited before readiness with code ${String(exit.code)} and signal ${String(exit.signal)}`,
    );
    this.name = 'ProjectRunExitedBeforeReadyError';
    this.exit = exit;
  }
}

export class StdinClosedError extends Error {
  constructor() {
    super('Terminal stdin is closed');
    this.name = 'StdinClosedError';
  }
}

export interface ProjectFileEntry {
  readonly path: string;
  /** `link`: a symbolic link, never followed; `size` is its target's UTF-8 bytes. */
  readonly kind: 'file' | 'dir' | 'link';
  readonly size: number;
  readonly version: string;
  /** Present exactly on a link: its target, verbatim. */
  readonly target?: string;
}

export interface FileConflictDetails {
  readonly path: string;
  readonly expectedVersion: string | null;
  readonly actualVersion: string | null;
  readonly actualEntry: ProjectFileEntry | null;
  readonly actualBytes: Uint8Array | null;
}

/** Public, project-rooted CAS evidence. Owner identity and revisions stay private. */
export class FileConflictError extends Error {
  readonly path: string;
  readonly expectedVersion: string | null;
  readonly actualVersion: string | null;
  readonly actualEntry: ProjectFileEntry | null;
  readonly actualBytes: Uint8Array | null;

  constructor(details: FileConflictDetails) {
    super(
      `FileConflictError: ${details.path} expected ${details.expectedVersion ?? '<absent>'}, actual ${details.actualVersion ?? '<absent>'}`,
    );
    this.name = 'FileConflictError';
    this.path = details.path;
    this.expectedVersion = details.expectedVersion;
    this.actualVersion = details.actualVersion;
    this.actualEntry =
      details.actualEntry === null ? null : Object.freeze({ ...details.actualEntry });
    this.actualBytes =
      (details.actualBytes == null ? undefined : new Uint8Array(details.actualBytes)) ?? null;
  }
}

export type ProjectFileOperation =
  | 'readFile'
  | 'readdir'
  | 'writeFile'
  | 'mkdir'
  | 'rename'
  | 'remove'
  | 'openDocument'
  | 'saveDocument';

export type ProjectMutationOutcome = 'applied' | 'unknown' | null;

export interface ProjectFileOperationFailure {
  readonly operation: ProjectFileOperation;
  readonly path: string;
  readonly targetPath?: string;
  readonly mutationOutcome: ProjectMutationOutcome;
}

/** Stable safe failure: loud outcome semantics without leaking owner evidence. */
export class ProjectFileOperationError extends Error {
  readonly operation: ProjectFileOperation;
  readonly path: string;
  readonly targetPath?: string;
  readonly mutationOutcome: ProjectMutationOutcome;

  constructor(details: ProjectFileOperationFailure) {
    const target = details.targetPath === undefined ? '' : ` -> ${details.targetPath}`;
    const outcome = details.mutationOutcome === null ? 'read' : details.mutationOutcome;
    super(
      `ProjectFileOperationError: ${details.operation} ${details.path}${target} failed (${outcome})`,
    );
    this.name = 'ProjectFileOperationError';
    this.operation = details.operation;
    this.path = details.path;
    if (details.targetPath !== undefined) this.targetPath = details.targetPath;
    this.mutationOutcome = details.mutationOutcome;
  }
}

export type ProjectDocumentInvalidation = 'rename' | 'delete' | 'reset';

export class DirtyProjectDocumentError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`DirtyProjectDocumentError: ${path} has unsaved changes; choose save or discard`);
    this.name = 'DirtyProjectDocumentError';
    this.path = path;
  }
}

export class StaleProjectDocumentError extends Error {
  readonly path: string;
  readonly reason: ProjectDocumentInvalidation;

  constructor(path: string, reason: ProjectDocumentInvalidation) {
    super(`StaleProjectDocumentError: ${path} became stale after ${reason}`);
    this.name = 'StaleProjectDocumentError';
    this.path = path;
    this.reason = reason;
  }
}

export class ProjectDocumentSaveInProgressError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`ProjectDocumentSaveInProgressError: ${path} already has a save in progress`);
    this.name = 'ProjectDocumentSaveInProgressError';
    this.path = path;
  }
}

export function isRetryableProjectClosePreflightError(
  error: unknown,
): error is DirtyProjectDocumentError | ProjectDocumentSaveInProgressError {
  return (
    error instanceof DirtyProjectDocumentError ||
    error instanceof ProjectDocumentSaveInProgressError
  );
}

export interface SerializedWorkbenchOwnerError {
  readonly name: string;
  readonly message: string;
  readonly conflictingPaths?: readonly string[];
}

export function inspectSerializedWorkbenchOwnerError(
  value: unknown,
): SerializedWorkbenchOwnerError {
  const invalid = (): never => {
    throw new TypeError('Invalid serialized owner error');
  };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !['name', 'message', 'conflictingPaths'].includes(key))
      return invalid();
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property === undefined || !property.enumerable || !('value' in property)) return invalid();
    fields[key] = property.value;
  }
  if (
    typeof fields.name !== 'string' ||
    fields.name.length === 0 ||
    typeof fields.message !== 'string'
  )
    return invalid();
  const conflict = fields.name === 'SnapshotApplicationConflictError';
  if (Object.hasOwn(fields, 'conflictingPaths') !== conflict) return invalid();
  return Object.freeze({
    name: fields.name,
    message: fields.message,
    ...(conflict ? { conflictingPaths: snapshotConflictPaths(fields.conflictingPaths) } : {}),
  });
}

/** Clone-safe owner failure payload; protocol inspection owns field validation. */
export function serializeWorkbenchOwnerError(error: unknown): SerializedWorkbenchOwnerError {
  if (error instanceof Error) {
    return Object.freeze({
      name: error.name.length > 0 ? error.name : 'Error',
      message: error.message,
      ...(error instanceof SnapshotApplicationConflictError
        ? { conflictingPaths: snapshotConflictPaths(error.conflictingPaths) }
        : {}),
    });
  }
  return Object.freeze({ name: 'Error', message: String(error) });
}

/** Restore owner-crossing public domain prototypes without guessing constructor data. */
export function deserializeWorkbenchOwnerError(value: SerializedWorkbenchOwnerError): Error {
  if (value.name === 'SnapshotApplicationConflictError') {
    const error = new SnapshotApplicationConflictError(
      snapshotConflictPaths(value.conflictingPaths),
    );
    error.message = value.message;
    return error;
  }
  const error = new Error(value.message);
  const prototype =
    value.name === 'ProjectDefinitionMismatchError'
      ? ProjectDefinitionMismatchError.prototype
      : value.name === 'ProjectBusyError'
        ? ProjectBusyError.prototype
        : value.name === 'ClosedHandleError'
          ? ClosedHandleError.prototype
          : Error.prototype;
  Object.setPrototypeOf(error, prototype);
  error.name = value.name;
  return error;
}
