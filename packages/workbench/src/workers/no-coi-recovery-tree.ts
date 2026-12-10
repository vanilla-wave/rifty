import type {
  ToolchainActivationState,
  ToolchainRecoveryFile,
  ToolchainRecoveryLink,
} from '@riftydev/runtime-js/internal';
/**
 * The no-COI toolchain recovery image of the whole VFS (ADR-0596): files, directories, links
 * (never followed: a `.bin` link is not its target's bytes, a dir link may loop) and each mode
 * that is not 0o644 / 0o755.
 */
import { type FsSync, dirname } from '@riftydev/vfs';

export type ToolchainRecoveryState = ToolchainActivationState;

export interface ToolchainRecoveryTree {
  readonly files: readonly ToolchainRecoveryFile[];
  readonly directories: readonly string[];
  readonly links: readonly ToolchainRecoveryLink[];
  readonly modes: Readonly<Record<string, number>>;
}

const byPath = (left: { path: string }, right: { path: string }): number =>
  left.path.localeCompare(right.path);

export function readRecoveryTree(
  fs: Pick<FsSync, 'readdirSync' | 'lstatSync' | 'readlinkSync'>,
  readFile: (path: string) => Uint8Array,
): ToolchainRecoveryTree {
  const files: ToolchainRecoveryFile[] = [];
  const directories: string[] = [];
  const links: ToolchainRecoveryLink[] = [];
  const modes: Record<string, number> = Object.create(null);
  const keepMode = (path: string, fallback: number): void => {
    const mode = fs.lstatSync(path).mode ?? fallback;
    if (mode !== fallback) modes[path] = mode;
  };
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory)) {
      const path = directory === '/' ? `/${entry.name}` : `${directory}/${entry.name}`;
      if (entry.isSymbolicLink === true) {
        links.push({ path, target: fs.readlinkSync(path) });
        continue;
      }
      if (entry.isDirectory) {
        directories.push(path);
        keepMode(path, 0o755);
        walk(path);
        continue;
      }
      keepMode(path, 0o644);
      // The worker message takes byte ownership through structured clone before the next task.
      files.push({ path, data: readFile(path) });
    }
  };
  walk('/');
  return {
    files: Object.freeze(files.sort(byPath)),
    directories: Object.freeze(directories.sort()),
    links: Object.freeze(links.sort(byPath)),
    modes: Object.freeze(modes),
  };
}

/** After the image's files and directories: its links, then its modes. */
export function applyRecoveryLinksAndModes(
  fs: Pick<FsSync, 'mkdirSync' | 'rmSync' | 'symlinkSync' | 'chmodSync'>,
  state: Pick<ToolchainRecoveryState, 'links' | 'modes'>,
): void {
  for (const link of state.links ?? []) {
    fs.mkdirSync(dirname(link.path), { recursive: true });
    fs.rmSync(link.path, { recursive: true, force: true });
    fs.symlinkSync(link.target, link.path);
  }
  for (const [path, mode] of Object.entries(state.modes ?? {})) fs.chmodSync(path, mode);
}
