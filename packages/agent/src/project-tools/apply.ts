import { type Project, ProjectToolError, resolve } from './files.ts';
import { type PlannedChange, parseUnifiedPatch, planUnifiedPatch } from './patch.ts';
import { lookup } from './search.ts';

export type PatchResult =
  | { readonly ok: true; readonly changes: readonly PlannedChange[] }
  /**
   * Writes stopped at `path`: a host write failed, or the file changed after validation. `applied`
   * were written; `written` is what is known of `path` — `'no'` when rifty refused it (stale file)
   * or the host said nothing was applied, `'yes'`/`'unknown'` from the host's `mutationOutcome`,
   * `'unknown'` when the host did not say.
   */
  | {
      readonly ok: false;
      readonly applied: readonly string[];
      readonly path: string;
      readonly written: 'no' | 'yes' | 'unknown';
      readonly error: unknown;
    };

function hostOutcome(error: unknown): 'no' | 'yes' | 'unknown' {
  const outcome =
    error !== null && typeof error === 'object' && 'mutationOutcome' in error
      ? error.mutationOutcome
      : undefined;
  if (outcome === 'applied') return 'yes';
  return outcome === null ? 'no' : 'unknown';
}

/**
 * Apply a unified diff (paths relative to `project.root`). Every touched file is read and every
 * hunk validated before the first write — a validation failure throws, nothing written. Each write
 * refuses a file that changed since validation (`patch-changed`); writes stop at the first failure.
 */
export async function applyPatch(project: Project, patch: string): Promise<PatchResult> {
  const { files, root } = project;
  const before = new Map<string, string | null>();
  for (const file of parseUnifiedPatch(patch)) {
    for (const name of [file.oldPath, file.newPath]) {
      if (name === null || before.has(name)) continue;
      const path = resolve(root, name);
      const kind = await lookup(project, path);
      if (kind === 'dir') throw new ProjectToolError('not-a-file', `Not a file: ${path}`, { path });
      before.set(name, kind === null ? null : await files.read(path));
    }
  }
  const changes = planUnifiedPatch(patch, (name) => {
    if (!before.has(name)) throw new Error(`Unplanned patch read: ${name}`);
    return before.get(name) ?? null;
  });
  const applied: string[] = [];
  for (const change of changes) {
    let refused = false;
    try {
      await files.change(resolve(root, change.path), (current) => {
        // A throwing transform gives the host nothing to write.
        refused = true;
        if (current !== before.get(change.path))
          throw new ProjectToolError(
            'patch-changed',
            `Patch file changed since validation: ${change.path}`,
            { path: change.path },
          );
        if (change.action !== 'delete' && change.content === undefined)
          throw new Error(`Patch content absent: ${change.path}`);
        refused = false;
        return change.action === 'delete' ? null : (change.content ?? null);
      });
    } catch (error) {
      const written = refused ? 'no' : hostOutcome(error);
      return { ok: false, applied, path: change.path, written, error };
    }
    applied.push(change.path);
  }
  return { ok: true, changes };
}
