import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { NotImplementedError } from '@riftydev/io';
import { type Static, type TSchema, Type } from 'typebox';
import { editMatchFailure } from './edit-hint.ts';
import { mutationDiagnostics } from './mutation-diagnostics.ts';
import { applyPatch } from './project-tools/apply.ts';
import { type Project, ProjectToolError } from './project-tools/files.ts';
import { type ProjectEntry, glob, grep, list } from './project-tools/search.ts';
import { capToolText, projectPath } from './text.ts';
import { assertPiValidates } from './typebox-guard.ts';
import type { AgentCapabilities, AgentSessionEvent } from './types.ts';
import { hostError } from './workbench-host.ts';

type Tool = AgentTool<TSchema, unknown>;
const failure = Symbol('agent tool failure');
const outcome = Symbol('agent mutation outcome without host diagnostics');

/** `ls -F` marks (`dir/`, `link@`); a link's target as `ls -l` when the host reads it. */
function listLine(entry: ProjectEntry): string {
  if (entry.kind === 'dir') return `${entry.path}/`;
  if (entry.kind === 'file') return entry.path;
  return entry.target === undefined ? `${entry.path}@` : `${entry.path} -> ${entry.target}`;
}

function result(text: string, details: unknown = {}): AgentToolResult<unknown> {
  return { content: [{ type: 'text', text }], details };
}

function failedResult(text: string, details: Record<string, unknown>): AgentToolResult<unknown> {
  return result(text, { ...details, [failure]: true });
}

function mutationResult(
  text: string,
  diagnostics: string,
  details: Record<string, unknown> = {},
): AgentToolResult<unknown> {
  return result(`${text}\n${diagnostics}`, { ...details, [outcome]: text });
}

/** Mutation text minus host diagnostics, whose timing varies between equal calls. */
export function outcomeWithoutDiagnostics(value: AgentToolResult<unknown>): string | undefined {
  const text =
    value.details !== null && typeof value.details === 'object'
      ? Reflect.get(value.details, outcome)
      : undefined;
  return typeof text === 'string' ? text : undefined;
}

function modelResultText(metadata: Record<string, unknown>, body: string): string {
  const heading = JSON.stringify(metadata);
  return body ? `${heading}\n${body}` : heading;
}

export function isToolFailure(value: AgentToolResult<unknown>): boolean {
  return (
    value.details !== null &&
    typeof value.details === 'object' &&
    Reflect.get(value.details, failure) === true
  );
}

function tool<S extends TSchema>(
  name: string,
  description: string,
  parameters: S,
  execute: (args: Static<S>, signal?: AbortSignal) => Promise<AgentToolResult<unknown>>,
): Tool {
  const value: AgentTool<S, unknown> = {
    name,
    label: name,
    description,
    parameters,
    // pi-schema validates the TypeBox JSON Schema; its static type covers fewer kinds.
    execute: (_id, args, signal) => execute(args as Static<S>, signal),
  };
  // Pi validates parameters before dispatch; registry erases each schema's generic.
  return value as unknown as Tool;
}

/**
 * Tool text predates ProjectToolError: a wrapped error (host, RegExp, path) renders as itself,
 * the rest as a plain Error, engine messages prefixed with the tool name.
 */
function legacyError(error: unknown): never {
  if (!(error instanceof ProjectToolError)) throw error;
  if (error.cause !== undefined) throw error.cause;
  throw new Error(
    error.code.startsWith('patch-') ? `apply_patch: ${error.message}` : error.message,
  );
}

export function standardTools(
  root: string,
  capabilities: AgentCapabilities,
  emit: (event: AgentSessionEvent) => void,
): Tool[] {
  const tools: Tool[] = [];
  const path = (input: string) => projectPath(root, input);
  const files = capabilities.files;
  if (files) {
    const project: Project = { files, root };
    tools.push(
      tool(
        'read_file',
        'Read a UTF-8 project file; optional 1-based line offset and line limit. Results capped to 16 KiB.',
        Type.Object({
          path: Type.String(),
          offset: Type.Optional(Type.Integer({ minimum: 1 })),
          limit: Type.Optional(Type.Integer({ minimum: 1 })),
        }),
        async (args) => {
          const text = await files.read(path(args.path));
          const offset = (args.offset ?? 1) - 1;
          return result(
            args.offset === undefined && args.limit === undefined
              ? text
              : text
                  .split('\n')
                  .slice(offset, args.limit === undefined ? undefined : offset + args.limit)
                  .join('\n'),
          );
        },
      ),
      tool(
        'write_file',
        'Create or replace a project text file; creates parent directories.',
        Type.Object({ path: Type.String(), content: Type.String() }),
        async (args, signal) => {
          await files.change(path(args.path), () => args.content);
          return mutationResult(
            `wrote ${new TextEncoder().encode(args.content).length} bytes to ${args.path}`,
            await mutationDiagnostics(capabilities, [{ path: path(args.path) }], signal),
          );
        },
      ),
      tool(
        'edit_file',
        'Replace exactly one unique occurrence of old with new; no fuzzy matching.',
        Type.Object({ path: Type.String(), old: Type.String(), new: Type.String() }),
        async (args, signal) => {
          await files.change(path(args.path), (current) => {
            if (current === null) throw new Error(`File does not exist: ${args.path}`);
            if (!args.old) throw new Error('edit_file: old must not be empty');
            const at = current.indexOf(args.old);
            const failure = editMatchFailure(current, args.old, args.path);
            if (failure) throw new Error(failure);
            return current.slice(0, at) + args.new + current.slice(at + args.old.length);
          });
          return mutationResult(
            `edited ${args.path}`,
            await mutationDiagnostics(capabilities, [{ path: path(args.path) }], signal),
          );
        },
      ),
      tool(
        'apply_patch',
        'Apply a standard unified diff. All hunks are checked before writes; no fuzzy matching. A host failure may leave explicitly reported partial writes.',
        Type.Object({ patch: Type.String() }),
        async (args, signal) => {
          const outcome = await applyPatch(project, args.patch).catch(legacyError);
          if (!outcome.ok) {
            const error = hostError(
              outcome.error instanceof ProjectToolError
                ? new Error(outcome.error.message)
                : outcome.error,
            );
            return failedResult(
              `Patch failed after ${outcome.applied.length} file changes: ${JSON.stringify(error)}`,
              { status: 'failed', applied: outcome.applied, error },
            );
          }
          const applied = outcome.changes.map((change) => change.path);
          return mutationResult(
            `patched ${applied.join(', ')}`,
            await mutationDiagnostics(
              capabilities,
              outcome.changes.map((change) => ({
                path: path(change.path),
                deleted: change.action === 'delete',
              })),
              signal,
            ),
            { applied },
          );
        },
      ),
      tool(
        'list_files',
        'List project paths recursively (dir/, link -> target, not descended); node_modules/.git/dist excluded; 2000-entry bound.',
        Type.Object({ path: Type.Optional(Type.String()) }),
        async (args) => {
          const tree = await list(project, args.path || '.').catch(legacyError);
          return result(
            tree.entries.map(listLine).join('\n') +
              (tree.capped ? '\n[listing capped at 2000 entries]' : ''),
          );
        },
      ),
      tool(
        'glob',
        "Match project-relative file paths with Node's path.matchesGlob syntax: **, *, ?, {a,b}, [abc]; dot files match; node_modules/.git/dist excluded. Write a literal [ as [[], e.g. app/[[]slug[]]/page.tsx; braces around a comma always expand, so match such a name with ? in their place (?a,b?.ts).",
        Type.Object({ pattern: Type.String() }),
        async (args) => {
          const found = await glob(project, args.pattern).catch(legacyError);
          return result(
            found.paths.join('\n') + (found.capped ? '\n[search capped at 2000 entries]' : ''),
          );
        },
      ),
      tool(
        'grep',
        'Search project text files using a JavaScript regexp; returns path:line: text. 500 matches maximum.',
        Type.Object({
          pattern: Type.String(),
          path: Type.Optional(Type.String()),
          ignoreCase: Type.Optional(Type.Boolean()),
        }),
        async (args) => {
          const found = await grep(project, args).catch(legacyError);
          const lines = found.matches.map((match) => `${match.path}:${match.line}: ${match.text}`);
          if (found.capped === 'matches')
            return result(`${lines.join('\n')}\n[matches capped at 500]`);
          return result(
            lines.join('\n') + (found.capped ? '\n[search capped at 2000 entries]' : ''),
          );
        },
      ),
    );
  }
  const shell = capabilities.shell;
  if (shell)
    tools.push(
      tool(
        'shell',
        'Run a command in the host project shell. Errors and nonzero exit codes are reported; Stop cancels the active command.',
        Type.Object({ command: Type.String() }),
        async (args, signal) => {
          const output: string[] = [];
          const outcome = await shell(args.command, signal, (chunk, stream) => {
            output.push(chunk);
            emit({ type: 'output', command: args.command, chunk, stream });
          });
          const makeResult =
            outcome.status !== 'exited' || outcome.exitCode !== 0 ? failedResult : result;
          const details = {
            ...outcome,
            command: args.command,
          };
          return makeResult(
            modelResultText(
              {
                status: outcome.status,
                exitCode: outcome.exitCode,
                ...(outcome.worker === undefined ? {} : { worker: outcome.worker }),
                ...(outcome.effects === undefined ? {} : { effects: outcome.effects }),
                ...(outcome.error === undefined
                  ? {}
                  : {
                      error:
                        outcome.error instanceof Error ? hostError(outcome.error) : outcome.error,
                    }),
              },
              output.length ? output.join('') : `${outcome.stdout}${outcome.stderr}`,
            ),
            details,
          );
        },
      ),
    );
  if (capabilities.diagnostics) {
    const diagnostics = capabilities.diagnostics;
    tools.push(
      tool(
        'diagnostics',
        'Return the host TypeScript syntactic and semantic diagnostics.',
        Type.Object({ path: Type.String() }),
        async (args) => result(JSON.stringify(await diagnostics(path(args.path)))),
      ),
    );
  }
  const preview = capabilities.preview;
  if (preview) {
    tools.push(
      tool(
        'preview_fetch',
        'GET a path relative to the current preview URL.',
        Type.Object({ path: Type.Optional(Type.String()) }),
        async (args, signal) => {
          const response = await preview.fetch(args.path ?? '', signal);
          const makeResult = response.status >= 400 ? failedResult : result;
          const details = { statusCode: response.status };
          return makeResult(modelResultText(details, response.body), details);
        },
      ),
    );
    for (const method of ['query', 'click', 'type'] as const) {
      const operation = preview[method];
      if (!operation) continue;
      tools.push(
        tool(
          `preview_${method}`,
          `${method} the current host preview DOM; no implicit waiting.`,
          Type.Object({
            selector: Type.String(),
            ...(method === 'type' ? { text: Type.String() } : {}),
          }),
          async (args) =>
            result(
              JSON.stringify(
                await operation.call(
                  preview,
                  args.selector,
                  'text' in args ? String(args.text) : '',
                ),
              ),
            ),
        ),
      );
    }
  }
  return tools;
}

export function wrapTool(original: Tool, capFinal = true): Tool {
  assertPiValidates(original.name, original.parameters);
  return {
    ...original,
    async execute(id, args, signal, update) {
      const capped = (value: AgentToolResult<unknown>, cap = capFinal) => {
        if (value.content.some((block) => block.type !== 'text'))
          throw new NotImplementedError('agent.tool-image-result');
        return {
          ...value,
          content: [
            {
              type: 'text' as const,
              text: (cap ? capToolText : (text: string) => text)(
                value.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n'),
              ),
            },
          ],
        };
      };
      try {
        signal?.throwIfAborted();
        return capped(
          await original.execute(
            id,
            args,
            signal,
            update ? (value) => update(capped(value, true)) : undefined,
          ),
        );
      } catch (error) {
        return capped(
          failedResult(JSON.stringify(hostError(error)), {
            status: signal?.aborted ? 'cancelled' : 'failed',
            error: hostError(error),
          }),
        );
      }
    },
  };
}
