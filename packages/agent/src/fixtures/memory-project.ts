import { MemoryVfs } from '../../../vfs/src/index.ts';
import { type AgentFiles, type Project, decodeText } from '../project-tools/index.ts';

/** A `Project` over a real Memory VFS, decoding like the in-repo hosts. */
export async function memoryProject(
  entries: Record<string, string | Uint8Array>,
  options: {
    readonly root?: string;
    readonly read?: (path: string, next: () => Promise<string>) => Promise<string>;
    readonly beforeChange?: (path: string) => Promise<void>;
    /** Runs after the write: a host failure that applied. */
    readonly afterChange?: (path: string) => Promise<void>;
  } = {},
): Promise<{ project: Project; vfs: MemoryVfs }> {
  const vfs = new MemoryVfs();
  const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
  for (const [path, content] of Object.entries(entries)) {
    await vfs.mkdir(parent(path), { recursive: true });
    await vfs.writeFile(path, content);
  }
  const read = async (path: string) => decodeText(await vfs.readFile(path));
  const files: AgentFiles = {
    read: (path) => (options.read ? options.read(path, () => read(path)) : read(path)),
    list: async (path) =>
      (await vfs.readdir(path)).map((entry) => ({
        path: `${path === '/' ? '' : path}/${entry.name}`,
        kind: entry.isDirectory ? ('dir' as const) : ('file' as const),
      })),
    async change(path, transform) {
      await options.beforeChange?.(path);
      const next = transform((await vfs.exists(path)) ? await read(path) : null);
      if (next === null) await vfs.rm(path);
      else {
        await vfs.mkdir(parent(path), { recursive: true });
        await vfs.writeFile(path, next);
      }
      await options.afterChange?.(path);
    },
  };
  return { project: { files, root: options.root ?? '/work' }, vfs };
}
