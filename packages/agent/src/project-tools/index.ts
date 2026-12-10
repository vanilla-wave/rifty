// `@riftydev/agent/project-tools`: the agent's file-editing primitives for hosts with their own
// agent loop. Imports neither Pi nor the session runtime (`entry-graph.test.ts`).
export {
  type AgentFileEntry,
  type AgentFiles,
  NonTextFileError,
  type Project,
  ProjectToolError,
  type ProjectToolErrorCode,
  decodeText,
} from './files.ts';
export {
  type FilePatch,
  type PatchHunk,
  type PlannedChange,
  parseUnifiedPatch,
  planUnifiedPatch,
} from './patch.ts';
export { type PatchResult, applyPatch } from './apply.ts';
export { type GrepMatch, type ProjectEntry, glob, grep, list } from './search.ts';
