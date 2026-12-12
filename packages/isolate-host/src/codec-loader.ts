/** `dist/codec.js`: rifty's MemoryFs and the snapshot codec, bundled (`src/codec.ts`). */
export interface Fs {
  existsSync(path: string): boolean;
  readFileBytesSync(path: string): Uint8Array;
  writeFileSync(path: string, data: Uint8Array): void;
  readdirSync(path: string): readonly {
    name: string;
    isFile: boolean;
    isDirectory: boolean;
    isSymbolicLink?: boolean;
  }[];
  mkdirSync(path: string, options: { recursive?: boolean }): void;
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
  statSync(path: string): {
    isFile: boolean;
    isDirectory: boolean;
    size?: number;
    mtime?: number;
    atime?: number;
    metadata?: { ctime: number; birthtime: number };
  };
  restoreStatSync(path: string, stat: EntryTimes): void;
  /** The entry itself, a link not followed. */
  lstatSync(path: string): { isSymbolicLink?: boolean; size?: number };
  readlinkSync(path: string): string;
  /** Over a template: a run boundary, what was only read is not held. */
  forgetReads?(): void;
}
/**
 * A store (`MemoryFsSync`, `LayeredFsSync`): never follows a link (ADR-0596), so a snapshot keeps
 * one as a link; a call that must follow one throws the store's internal `ELINK`.
 */
export interface MemoryFs extends Fs {
  symlinkSync(target: string, path: string): void;
  chmodSync(path: string, mode: number): void;
  /** Every entry, pre-order, siblings in code-unit order, no path resolved. */
  describe(
    visit: (
      node:
        | { kind: 'dir'; path: string; times: EntryTimes; mode: number; names: readonly string[] }
        | { kind: 'file'; path: string; times: EntryTimes; mode: number; bytes: Uint8Array }
        | { kind: 'link'; path: string; times: EntryTimes; target: string },
      depth: number,
    ) => void,
  ): void;
}
/** vfs `AskedPath`: what a path asks for, as Linux's walk reads the string. */
export interface AskedPath {
  /** The final entry, absolute; a `..` after a name kept, a final `.` kept (`/x/.`). */
  readonly entry: string;
  /** What a lookup walks: `entry`, `/.` added when `slashed`. */
  readonly path: string;
  /** A `/` after the final name. */
  readonly slashed: boolean;
  /** The final component: `''` the root, `.`, `..`, else the name. */
  readonly name: string;
}
/** vfs `LinkResolvingFsSync`: a store's paths as a namespace, links followed as Linux does. */
export interface LinkView extends Fs {
  /** The physical path: no `.`, `..` or link before the final name, the final one followed if `follow`. */
  canonical(path: string, follow: boolean): string;
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
  /** Make missing physical parents in walk order (one walk, 40 links). */
  makeParents(asked: AskedPath, make: (dir: string) => void): void;
  /** `open(O_CREAT)`: `call` (given `asked.entry`) runs once the open's own answers allow it. */
  create<T>(asked: AskedPath, call: (entry: string) => T): T;
  /** The final entry's stat, its link followed when `follow` (a slashed one always, a directory). */
  lookup(asked: AskedPath, follow: boolean): { isDirectory: boolean };
  /** `unlink(2)` of what `asked` names. */
  unlink(asked: AskedPath): void;
  /** `rmdir(2)` of what `asked` names. */
  rmdir(asked: AskedPath): void;
}
export interface EntryTimes {
  readonly mtimeMs: number;
  readonly atimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}
/** A template's immutable index (vfs `TemplateIndex`): built once per process from its pack. */
export interface TemplateIndex {
  get(path: string): { readonly dir: boolean } | undefined;
  children(path: string): readonly string[];
  /** The most a state's wire bytes exceed its count by (isolate-guest `TemplateIndex`). */
  readonly slack: number;
}
export interface PackEntry {
  readonly path: string;
  readonly dir: boolean;
  readonly bytes?: Uint8Array;
  readonly times: EntryTimes;
  readonly mode?: number;
  /** A link's target. */
  readonly link?: string;
}
export interface Codec {
  MemoryFsSync: new () => MemoryFs;
  LayeredFsSync: new (index: TemplateIndex) => Fs;
  packTemplate(entries: readonly PackEntry[]): Uint8Array;
  templateIndex(pack: Uint8Array): TemplateIndex;
  /** The state cap's count of a layered sandbox: `snapshotBudget` of the same tree without a template. */
  layeredStateBudget(fs: Fs, index: TemplateIndex): number;
  writeLayeredState(fs: Fs, options: { maxBytes: number }): Uint8Array;
  decodeLayeredState(index: TemplateIndex, bytes: Uint8Array, options: { maxBytes: number }): Fs;
  GUEST_DIRS: readonly string[];
  /** `fs` as a namespace: its links followed (host ops, as Node's `fs` would). */
  linkView(fs: Fs): LinkView;
  /** What `raw` asks for, a relative one anchored at `cwd`. */
  askedPath(raw: string, cwd: string): AskedPath;
  snapshotFs(fs: Fs, options: SnapshotOptions): Uint8Array;
  /** The least `maxBytes` the snapshot of `fs` fits (ADR-0567 §7). */
  snapshotBudget(fs: Fs): number;
  restoreFs(fs: Fs, bytes: Uint8Array, options: SnapshotOptions): void;
  readDepSnapshotTar(bytes: Uint8Array): readonly TarEntry[];
  readDepSnapshotManifest(entries: readonly TarEntry[]): Record<string, unknown>;
  /** Host-function values (ADR-0591 §5): one value as bytes, or a `HostValueRefusal`. */
  encodeHostValue(value: unknown, isProxy: (value: object) => boolean): Uint8Array;
  /** Hostile bytes as fresh values of this realm, or a throw. */
  decodeHostValue(bytes: Uint8Array): unknown;
  HostValueRefusal: abstract new (...args: never[]) => HostValueRefusal;
  MAX_HOST_CALLS: number;
  MAX_HOST_VALUE_BYTES: number;
}
/** Why a value does not cross: `limit` a bound, else not a plain value. */
export interface HostValueRefusal {
  readonly limit: boolean;
  readonly detail: string;
}
/** An entry of a `produceDependencySnapshot` tar (`@riftydev/npm-client` envelope reader). */
export interface TarEntry {
  readonly path: string;
  readonly directory: boolean;
  readonly bytes: Uint8Array;
  /** Permission bits. */
  readonly mode: number;
  /** A symlink's target. */
  readonly link?: string;
  readonly mtimeMs: number;
}
export interface SnapshotOptions {
  readonly template: null;
  readonly maxBytes: number;
}
// `src/` in the workspace and `dist/` when packed are both one level under the package root.
let codec: Promise<Codec> | undefined;
export function loadCodec(): Promise<Codec> {
  codec ??= import(new URL('../dist/codec.js', import.meta.url).href) as Promise<Codec>;
  return codec;
}

/** The codec's budget for an empty sandbox (`GUEST_DIRS`): no cap may be lower. */
let emptyCost: number | undefined;
export function emptySandboxCost(c: Codec): number {
  if (emptyCost !== undefined) return emptyCost;
  const fs = new c.MemoryFsSync();
  for (const dir of c.GUEST_DIRS) fs.mkdirSync(dir, { recursive: true });
  emptyCost = c.snapshotBudget(fs);
  return emptyCost;
}
