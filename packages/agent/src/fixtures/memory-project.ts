import type { MemoryVfs } from '../../../vfs/src/index.ts';
import { createMemoryFs, linkView } from '../../../vfs/src/internal/index.ts';
import { type AgentFiles, type Project, decodeText } from '../project-tools/index.ts';

/**
 * A `Project` over a real Memory VFS as a realm sees it (links followed), decoding like the
 * in-repo hosts. `links`: link path → target, created after the files.
 */
export async function memoryProject(
  entries: Record<string, string | Uint8Array>,
  options: {
    readonly root?: string;
    readonly links?: Readonly<Record<string, string>>;
    readonly read?: (path: string, next: () => Promise<string>) => Promise<string>;
    readonly beforeChange?: (path: string) => Promise<void>;
    /** Runs after the write: a host failure that applied. */
    readonly afterChange?: (path: string) => Promise<void>;
  } = {},
): Promise<{ project: Project; vfs: MemoryVfs }> {
  const { vfs, fsSync } = createMemoryFs();
  const fs = linkView(fsSync);
  const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
  for (const [path, content] of Object.entries(entries)) {
    await vfs.mkdir(parent(path), { recursive: true });
    await vfs.writeFile(path, content);
  }
  for (const [path, target] of Object.entries(options.links ?? {})) {
    fs.mkdirSync(parent(path), { recursive: true });
    fs.symlinkSync(target, path);
  }
  const read = async (path: string) => decodeText(fs.readFileBytesSync(path));
  const files: AgentFiles = {
    read: (path) => (options.read ? options.read(path, () => read(path)) : read(path)),
    list: async (path) =>
      fs.readdirSync(path).map((entry) => {
        const child = `${path === '/' ? '' : path}/${entry.name}`;
        if (entry.isSymbolicLink)
          return { path: child, kind: 'link' as const, target: fs.readlinkSync(child) };
        return { path: child, kind: entry.isDirectory ? ('dir' as const) : ('file' as const) };
      }),
    async change(path, transform) {
      await options.beforeChange?.(path);
      const next = transform(fs.existsSync(path) ? await read(path) : null);
      if (next === null) fs.rmSync(path, {});
      else {
        fs.mkdirSync(parent(path), { recursive: true });
        fs.writeFileSync(path, new TextEncoder().encode(next));
      }
      await options.afterChange?.(path);
    },
  };
  return { project: { files, root: options.root ?? '/work' }, vfs };
}
