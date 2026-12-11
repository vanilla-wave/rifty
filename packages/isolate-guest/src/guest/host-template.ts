/**
 * Guest-side `TemplateIndex` backed by synchronous host callbacks: avoids copying the whole
 * template pack (e.g. 84 MiB) into each fresh isolate and avoids parsing its entire entry table
 * on every `exec`. Only directories and files the guest actually touches cross the boundary.
 */
import type { TemplateEntry, TemplateIndex } from '../template-layer.ts';

/**
 * Synchronous callbacks the worker exposes for one immutable template (v2: modes + links).
 * `meta(path)` → `[dir, size, mode, link, mtimeMs, atimeMs, ctimeMs, birthtimeMs]` or `null`.
 * `dir(path)` → flat `[name, dir, size, mode, link, mtimeMs, atimeMs, ctimeMs, birthtimeMs, ...]`.
 */
export interface HostTemplateBridge {
  readonly longest: number;
  readonly slack: number;
  meta(
    path: string,
  ): readonly [boolean, number, number, string | null, number, number, number, number] | null;
  dir(path: string): readonly (string | number | boolean | null)[];
  read(path: string): Uint8Array;
  readRange(path: string, position: number, length: number): Uint8Array;
  weight(origin: string, path: string): number;
  cjs?(
    origin: string,
    scopeType: string | undefined,
  ): {
    readonly kind: 'cjs' | 'esm';
    readonly source?: string;
    readonly dynamicImportHelperName?: string;
    readonly functionHelperName?: string;
    readonly globalKeyHelperName?: string;
    readonly validated?: boolean;
  } | null;
}

const EMPTY = new Uint8Array(0);
const NONE: readonly string[] = [];

function makeEntry(
  path: string,
  dir: boolean,
  size: number,
  mode: number,
  link: string | null,
  mtimeMs: number,
  atimeMs: number,
  ctimeMs: number,
  birthtimeMs: number,
  host: HostTemplateBridge,
): TemplateEntry {
  if (link !== null) {
    return { dir: false, bytes: EMPTY, mode, link, mtimeMs, atimeMs, ctimeMs, birthtimeMs };
  }
  if (dir) {
    return { dir: true, bytes: EMPTY, mode, size: 0, mtimeMs, atimeMs, ctimeMs, birthtimeMs };
  }
  let cached: Uint8Array | undefined;
  const readBytes = (): Uint8Array => {
    cached ??= host.read(path);
    return cached;
  };
  return {
    dir: false,
    get bytes(): Uint8Array {
      return readBytes();
    },
    mode,
    size,
    readBytes,
    readRange: (position: number, length: number): Uint8Array =>
      cached !== undefined
        ? cached.subarray(position, Math.min(cached.byteLength, position + length))
        : host.readRange(path, position, length),
    mtimeMs,
    atimeMs,
    ctimeMs,
    birthtimeMs,
  };
}

/** Build a lazy `TemplateIndex` over `host`; caches metadata per path/dir for this isolate's life. */
export function createHostTemplateIndex(host: HostTemplateBridge): TemplateIndex {
  const entryCache = new Map<string, TemplateEntry | null>();
  const childNamesCache = new Map<string, readonly string[]>();
  const childEntriesCache = new Map<string, readonly (readonly [string, TemplateEntry])[]>();

  const loadDir = (path: string): readonly (readonly [string, TemplateEntry])[] => {
    const hit = childEntriesCache.get(path);
    if (hit !== undefined) return hit;
    const flat = host.dir(path);
    const names: string[] = [];
    const pairs: (readonly [string, TemplateEntry])[] = [];
    const prefix = path === '/' ? '/' : `${path}/`;
    for (let i = 0; i < flat.length; i += 9) {
      const name = flat[i] as string;
      const dir = flat[i + 1] as boolean;
      const size = flat[i + 2] as number;
      const mode = flat[i + 3] as number;
      const link = flat[i + 4] as string | null;
      const mtimeMs = flat[i + 5] as number;
      const atimeMs = flat[i + 6] as number;
      const ctimeMs = flat[i + 7] as number;
      const birthtimeMs = flat[i + 8] as number;
      const childPath = `${prefix}${name}`;
      let entry = entryCache.get(childPath);
      if (entry === undefined || entry === null) {
        entry = makeEntry(
          childPath,
          dir,
          size,
          mode,
          link,
          mtimeMs,
          atimeMs,
          ctimeMs,
          birthtimeMs,
          host,
        );
        entryCache.set(childPath, entry);
      }
      names.push(name);
      pairs.push([name, entry]);
    }
    childNamesCache.set(path, names.length === 0 ? NONE : names);
    childEntriesCache.set(path, pairs);
    return pairs;
  };

  return {
    get(path: string): TemplateEntry | undefined {
      const hit = entryCache.get(path);
      if (hit !== undefined) return hit ?? undefined;
      const m = host.meta(path);
      if (m === null) {
        entryCache.set(path, null);
        return undefined;
      }
      const entry = makeEntry(path, m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], host);
      entryCache.set(path, entry);
      return entry;
    },
    children(path: string): readonly string[] {
      const hit = childNamesCache.get(path);
      if (hit !== undefined) return hit;
      loadDir(path);
      return childNamesCache.get(path) ?? NONE;
    },
    entries(path: string): readonly (readonly [string, TemplateEntry])[] {
      return loadDir(path);
    },
    weight(origin: string, path: string): number {
      return host.weight(origin, path);
    },
    longest: host.longest,
    slack: host.slack,
  };
}

/** Connect a host-backed lazy template's CJS transform cache to `fs`'s untouched origins. */
export function wireHostTemplateCjsCache(
  host: HostTemplateBridge,
  untouchedOrigin: (filename: string) => string | undefined,
  install: (
    fn: (
      filename: string,
      scopeType: string | undefined,
    ) => ReturnType<NonNullable<HostTemplateBridge['cjs']>> extends infer R
      ? Exclude<R, null> | undefined
      : never,
  ) => void,
): void {
  const hostCjs = host.cjs;
  if (hostCjs === undefined) return;
  install((filename, scopeType) => {
    const origin = untouchedOrigin(filename);
    if (origin === undefined) return undefined;
    const hit = hostCjs(origin, scopeType);
    return hit === null ? undefined : hit;
  });
}
