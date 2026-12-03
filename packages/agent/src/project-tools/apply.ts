import { type Project, ProjectToolError, resolve } from './files.ts';
import { type PlannedChange, parseUnifiedPatch, planUnifiedPatch } from './patch.ts';
import { lookup } from './search.ts';

export type PatchResult =
  | { readonly ok: true; readonly changes: readonly PlannedChange[] }
  /**
   * Writes stopped at `path`: a host write failed, or the file changed after validation. `applied`
   * were written. `written` is what rifty itself knows of `path`: `'no'` when it refused the write
   * (`patch-changed`), else `'unknown'` — the host's own error, kept in `error`, may say more.
   * Rests on `AgentFiles.change` calling the transform again only if its last result was not
   * written.
   */
  | {
      readonly ok: false;
      readonly applied: readonly string[];
      readonly path: string;
      readonly written: 'no' | 'unknown';
      readonly error: unknown;
    };

export async function applyPatch(project: Project, patch: string): Promise<PatchResult> {
  const { files, root } = project;
  // One key per file, with the write's own path semantics: the repeat gate, the pre-read, the
  // plan and the write all see the same path however the diff spells it.
  // A path that cannot be resolved keys as written; its error comes at the pre-read, after any
  // parse error main reported first.
  const canonical = (name: string) => {
    let path: string;
    try {
      path = resolve(root, name);
    } catch {
      return name;
    }
    return path === root ? '' : path.slice(root === '/' ? 1 : root.length + 1);
  };
  const before = new Map<string, string | null>();
  for (const file of parseUnifiedPatch(patch, canonical)) {
    for (const name of [file.oldPath, file.newPath]) {
      if (name === null || before.has(canonical(name))) continue;
      const path = resolve(root, name);
      const kind = await lookup(project, path);
      if (kind === 'dir') throw new ProjectToolError('not-a-file', `Not a file: ${path}`, { path });
      before.set(canonical(name), kind === null ? null : await files.read(path));
    }
  }
  const changes = planUnifiedPatch(
    patch,
    (name) => {
      if (!before.has(canonical(name))) throw new Error(`Unplanned patch read: ${name}`);
      return before.get(canonical(name)) ?? null;
    },
    canonical,
  );
  const applied: string[] = [];
  for (const change of changes) {
    let refused = false;
    try {
      await files.change(resolve(root, change.path), (current) => {
        // A throwing transform gives the host nothing to write.
        refused = true;
        if (current !== before.get(canonical(change.path)))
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
      const written = refused ? 'no' : 'unknown';
      return { ok: false, applied, path: change.path, written, error };
    }
    applied.push(change.path);
  }
  return { ok: true, changes };
}
