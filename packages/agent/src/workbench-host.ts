import { NotImplementedError } from '@riftydev/io';
import { ProjectFileOperationError } from '@riftydev/workbench';
import type { ProjectFileEntry, ProjectFiles, ProjectTerminalRun } from '@riftydev/workbench';
import { NonTextFileError, decodeText } from './project-tools/files.ts';
import type {
  AgentCommandResult,
  AgentFiles,
  AgentHost,
  WorkbenchAgentHostOptions,
} from './types.ts';

const encoder = new TextEncoder();

async function entryAt(files: ProjectFiles, path: string): Promise<ProjectFileEntry | undefined> {
  const parts = path.split('/').filter(Boolean);
  let directory = '/';
  let entry: ProjectFileEntry | undefined;
  for (const [index, name] of parts.entries()) {
    const selected = `${directory === '/' ? '' : directory}/${name}`;
    entry = (await files.readdir(directory)).find((candidate) => candidate.path === selected);
    if (!entry) return undefined;
    // A link before the final name is walked through: the host lists through it.
    if (index < parts.length - 1 && entry.kind === 'file')
      throw new Error(`Not a directory: ${selected}`);
    directory = selected;
  }
  return entry;
}

async function ensureParents(files: ProjectFiles, path: string): Promise<void> {
  let directory = '/';
  for (const name of path.split('/').filter(Boolean).slice(0, -1)) {
    const selected = `${directory === '/' ? '' : directory}/${name}`;
    const entry = (await files.readdir(directory)).find((candidate) => candidate.path === selected);
    if (!entry) await files.mkdir(selected, { expectedVersion: null });
    else if (entry.kind === 'file') throw new Error(`Not a directory: ${selected}`);
    directory = selected;
  }
}

export function createWorkbenchAgentHost(options: WorkbenchAgentHostOptions): AgentHost {
  const { session, companion } = options;
  const terminal = options.terminal ?? session.terminals.open();
  const files: AgentFiles = {
    async read(path) {
      return decodeText((await session.files.readFile(path)).bytes);
    },
    list: (path) => session.files.readdir(path),
    async change(path, transform) {
      const entry = await entryAt(session.files, path);
      // Versioned writes address the entry itself; a link's target has its own version.
      if (entry?.kind === 'link')
        throw new NotImplementedError('agent.workbench.change-through-link', path);
      if (entry && entry.kind !== 'file') throw new Error(`Not a file: ${path}`);
      const prior = entry ? await session.files.readFile(path) : null;
      const next = transform(prior ? decodeText(prior.bytes) : null);
      if (next === null) {
        if (!prior) throw new Error(`File does not exist: ${path}`);
        await session.files.remove(path, { expectedVersion: prior.version });
      } else {
        await ensureParents(session.files, path);
        await session.files.writeFile(path, encoder.encode(next), {
          expectedVersion: prior?.version ?? null,
        });
      }
    },
  };

  const shell = async (
    command: string,
    signal: AbortSignal | undefined,
    onOutput: (chunk: string, stream: 'stdout' | 'stderr') => void,
  ): Promise<AgentCommandResult> => {
    signal?.throwIfAborted();
    let stdout = '';
    let stderr = '';
    const detach = terminal.attach((chunk, stream) => {
      if (stream === 'stdout') stdout += chunk;
      else stderr += chunk;
      onOutput(chunk, stream);
    });
    let run: ProjectTerminalRun;
    try {
      run = terminal.run(command);
    } catch (error) {
      detach();
      throw error;
    }
    let stopping: Promise<unknown> | undefined;
    const stop = () => {
      stopping ??= run.stop();
      void stopping.catch(() => {});
    };
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    try {
      const [exitCode] = await Promise.all([run.exitCode, run.exited]);
      await stopping;
      return { status: signal?.aborted ? 'cancelled' : 'exited', exitCode, stdout, stderr };
    } finally {
      signal?.removeEventListener('abort', stop);
      try {
        await run.close();
      } finally {
        detach();
      }
    }
  };

  return {
    root: '/',
    capabilities() {
      const preview = options.preview?.();
      return {
        files,
        shell,
        ...(preview ? { preview } : {}),
        ...(companion
          ? {
              diagnostics: async (path: string) => {
                await companion.typescript.open(path, await files.read(path));
                return [
                  ...(await companion.typescript.getSyntacticDiagnostics(path)),
                  ...(await companion.typescript.getSemanticDiagnostics(path)),
                ];
              },
              diff: async () => {
                const state = await companion.scm.refresh();
                return Promise.all(
                  state.changes.map(async (change) => {
                    const diff = await companion.scm.diff(change);
                    return {
                      path: change.path,
                      original: decodeText(diff.original.bytes),
                      modified: decodeText(diff.modified.bytes),
                    };
                  }),
                );
              },
            }
          : {}),
        notes: [
          'Workbench shell cwd/environment persist between commands; files use project-rooted paths and versioned writes.',
        ],
      };
    },
    async close() {
      if (!options.terminal) await terminal.close();
    },
  };
}

export function hostError(error: unknown): Record<string, unknown> {
  // Model text of a non-text read predates NonTextFileError: the decoder's error, else a plain Error.
  if (error instanceof NonTextFileError)
    return hostError(error.cause instanceof Error ? error.cause : new Error(error.message));
  const inspected = error instanceof Error ? error : new Error(String(error));
  const fields = inspected as Error & { code?: unknown; path?: unknown };
  return {
    name: inspected.name,
    message: inspected.message,
    ...(typeof fields.code === 'string' ? { code: fields.code } : {}),
    ...(typeof fields.path === 'string' ? { path: fields.path } : {}),
    ...(error instanceof ProjectFileOperationError
      ? { mutationOutcome: error.mutationOutcome }
      : {}),
    ...('effects' in inspected ? { effects: inspected.effects } : {}),
  };
}
