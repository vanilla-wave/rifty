/**
 * Node v24.16.0's stream core (generate-node-streams.mjs): Node's builtin loader over the bindings
 * (`../bindings.ts` `coreBindings()`) and the process; `primordials` is the file's own import.
 */
export const PRIMORDIALS: readonly string[];
export const BINDINGS: readonly string[];
export const INTERNAL_BINDINGS: readonly string[];
export const PROCESS_MEMBERS: readonly string[];
export default function createNodeStreamCore(
  internalBinding: (id: string) => unknown,
  bind: (id: string) => unknown,
  process: object,
): (id: string) => unknown;
