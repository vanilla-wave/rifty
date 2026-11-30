/**
 * A sandbox template as one immutable layer (ADR-0572 §1, §5): the template pack (its index and
 * file bytes in one buffer, built once by the consumer, copied once into each run's isolate) and
 * the state of a `LayeredFsSync` on the consumer ↔ worker wire — an ADR-0567 v1 blob of its
 * explicit nodes and a row per node untouched from its template entry. Pure JS (`Uint8Array`,
 * `DataView`, `Map`, `String.fromCharCode`), so it runs in the bare isolate and in the consumer.
 * The reader trusts no state: one taken after guest code ran comes from the guest's realm.
 */
import {
  BLOB_FRAME,
  FsSnapshotError,
  type SnapshotFs,
  type SnapshotStat,
  entryCost,
  isCanonical,
  recordSize,
  restoreFs,
  snapshotFs,
  validTime,
} from './snapshot.ts';

/**
 * vfs's `TemplateIndex` / `LayerRow` / `DescribedNode` / `LayeredFsSync`, structurally (as
 * `SnapshotFs` is `MemoryFsSync`'s): the published entry carries no `@riftydev/vfs` import; the
 * caller hands in the class ({@link LayeredClasses}).
 */
type EntryTimes = SnapshotStat;
export interface TemplateEntry extends EntryTimes {
  readonly dir: boolean;
  readonly bytes: Uint8Array;
}
export interface TemplateIndex {
  get(path: string): TemplateEntry | undefined;
  children(path: string): readonly string[];
}
export interface LayerRow {
  readonly kind: 'lazy' | 'ref';
  readonly path: string;
  readonly origin: string;
  readonly times: EntryTimes;
}
export type DescribedNode =
  | { readonly kind: 'dir'; readonly path: string; readonly times: EntryTimes }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly times: EntryTimes;
      readonly bytes: Uint8Array;
    }
  | LayerRow;
/** What the state is read from. */
export interface DescribableFs {
  describe(visit: (node: DescribedNode) => void): void;
}
/** `LayeredFsSync`'s rebuild and the empty FS its explicit nodes are restored into. */
export interface LayeredClasses<L> {
  readonly MemoryFsSync: new () => SnapshotFs;
  readonly LayeredFsSync: {
    fromWire(index: TemplateIndex, explicit: SnapshotFs, rows: readonly LayerRow[]): L;
  };
}

const PACK_MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x54, 0x50, 0x4c]; // RIFTYTPL
const STATE_MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x4c, 0x59, 0x52]; // RIFTYLYR
const VERSION = 1;
const DIR = 1;
const FILE = 2;
const LAZY = 1;
const REF = 2;
/** magic + version + blob length. */
const STATE_HEAD = 16;
/** kind + two path lengths + four f64 times. */
const ROW = 41;

export interface PackEntry {
  readonly path: string;
  readonly dir: boolean;
  readonly bytes?: Uint8Array;
  readonly times: EntryTimes;
}

const times4 = (t: EntryTimes): number[] => [t.mtimeMs, t.atimeMs, t.ctimeMs, t.birthtimeMs];

/**
 * A template's pack: magic, version, entry count, then per entry kind, path (UTF-16 code units),
 * four times and, for a file, its offset and size in the bytes that follow the records.
 */
export function packTemplate(entries: readonly PackEntry[]): Uint8Array {
  let records = 16;
  let data = 0;
  for (const e of entries) {
    records += 1 + 4 + 2 * e.path.length + 32 + (e.dir ? 0 : 16);
    if (!e.dir) data += e.bytes?.byteLength ?? 0;
  }
  const out = new Uint8Array(records + data);
  const view = new DataView(out.buffer);
  out.set(PACK_MAGIC, 0);
  view.setUint32(8, VERSION, true);
  view.setUint32(12, entries.length, true);
  let o = 16;
  let at = 0;
  for (const e of entries) {
    out[o++] = e.dir ? DIR : FILE;
    view.setUint32(o, e.path.length, true);
    o += 4;
    for (let i = 0; i < e.path.length; i++, o += 2) view.setUint16(o, e.path.charCodeAt(i), true);
    for (const t of times4(e.times)) {
      view.setFloat64(o, t, true);
      o += 8;
    }
    if (!e.dir) {
      const bytes = e.bytes ?? new Uint8Array(0);
      view.setFloat64(o, at, true);
      view.setFloat64(o + 8, bytes.byteLength, true);
      o += 16;
      out.set(bytes, records + at);
      at += bytes.byteLength;
    }
  }
  return out;
}

const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/';
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/** UTF-16 code units at `o` as a string, in chunks (no spread of a long path). */
function text(view: DataView, o: number, units: number): string {
  let s = '';
  const chunk: number[] = [];
  for (let i = 0; i < units; i++) {
    chunk.push(view.getUint16(o + 2 * i, true));
    if (chunk.length === 4096) {
      s += String.fromCharCode(...chunk);
      chunk.length = 0;
    }
  }
  return s + String.fromCharCode(...chunk);
}

/** The index of a pack its own consumer built: file bytes are views into `pack`, never copied. */
export function templateIndex(pack: Uint8Array): TemplateIndex {
  const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  for (let i = 0; i < 8; i++)
    if (pack[i] !== PACK_MAGIC[i]) throw new TypeError('templateIndex: not a template pack');
  if (view.getUint32(8, true) !== VERSION) throw new TypeError('templateIndex: pack version');
  const count = view.getUint32(12, true);
  const entries = new Map<string, TemplateEntry>();
  const kids = new Map<string, string[]>();
  const files: { path: string; dir: boolean; off: number; size: number; t: number[] }[] = [];
  let o = 16;
  for (let n = 0; n < count; n++) {
    const kind = pack[o++];
    const units = view.getUint32(o, true);
    o += 4;
    const path = text(view, o, units);
    o += 2 * units;
    const t = [0, 1, 2, 3].map((i) => view.getFloat64(o + 8 * i, true));
    o += 32;
    let off = 0;
    let size = 0;
    if (kind === FILE) {
      off = view.getFloat64(o, true);
      size = view.getFloat64(o + 8, true);
      o += 16;
    }
    files.push({ path, dir: kind === DIR, off, size, t });
  }
  const data = o;
  const empty = new Uint8Array(0);
  for (const { path, dir, off, size, t } of files) {
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = t as [number, number, number, number];
    entries.set(path, {
      dir,
      bytes: dir ? empty : pack.subarray(data + off, data + off + size),
      mtimeMs,
      atimeMs,
      ctimeMs,
      birthtimeMs,
    });
    if (dir && !kids.has(path)) kids.set(path, []);
    if (path === '/') continue;
    const parent = parentOf(path);
    let list = kids.get(parent);
    if (list === undefined) {
      list = [];
      kids.set(parent, list);
    }
    list.push(nameOf(path));
  }
  for (const list of kids.values()) list.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const none: readonly string[] = [];
  return { get: (p) => entries.get(p), children: (p) => kids.get(p) ?? none };
}

const depthOf = (p: string): number => (p === '/' ? 0 : p.split('/').length - 1);
const tooLarge = (maxBytes: number): FsSnapshotError =>
  new FsSnapshotError(
    'ERR_FS_SNAPSHOT_TOO_LARGE',
    `the state needs more than maxBytes ${maxBytes} (bytes + 384 per entry or row + 8 per path code unit + 80 per level of depth)`,
  );

/** The state in describe order, its wire size and its charges. */
function collect(fs: DescribableFs): { nodes: DescribedNode[]; size: number; charges: number } {
  const nodes: DescribedNode[] = [];
  let size = STATE_HEAD + BLOB_FRAME + 4;
  let charges = 0;
  fs.describe((n) => {
    nodes.push(n);
    if (n.kind === 'dir') size += recordSize(n.path.length, null);
    else if (n.kind === 'file') size += recordSize(n.path.length, n.bytes.byteLength);
    else size += ROW + 2 * (n.path.length + n.origin.length);
    charges += entryCost(n.path.length, depthOf(n.path));
  });
  return { nodes, size, charges };
}

/**
 * The state cap's count of `fs` (ADR-0567 §7 units, ADR-0572 §6): its wire bytes + the charge of
 * each explicit node and row. Never an encode: file bytes are counted by length.
 */
export function layeredStateBudget(fs: DescribableFs): number {
  const { size, charges } = collect(fs);
  return size + charges;
}

/** The explicit nodes as the codec's input (a read-only view over the collected items). */
function explicitView(nodes: readonly DescribedNode[]): SnapshotFs {
  const byPath = new Map<string, DescribedNode>();
  const kids = new Map<string, { name: string; isFile: boolean; isDirectory: boolean }[]>();
  for (const n of nodes) {
    if (n.kind !== 'dir' && n.kind !== 'file') continue;
    byPath.set(n.path, n);
    if (n.kind === 'dir') kids.set(n.path, []);
    if (n.path !== '/')
      kids.get(parentOf(n.path))?.push({
        name: nameOf(n.path),
        isFile: n.kind === 'file',
        isDirectory: n.kind === 'dir',
      });
  }
  const get = (p: string): DescribedNode => byPath.get(p) as DescribedNode;
  const readOnly = (): never => {
    throw new TypeError('the explicit view is read-only');
  };
  return {
    readdirSync: (p) => kids.get(p) ?? [],
    statSync: (p) => {
      const n = get(p);
      return {
        isFile: n.kind === 'file',
        isDirectory: n.kind === 'dir',
        mtime: n.times.mtimeMs,
        atime: n.times.atimeMs,
        metadata: { ino: 0, ctime: n.times.ctimeMs, birthtime: n.times.birthtimeMs },
      };
    },
    readFileBytesSync: (p) => {
      const n = get(p);
      return n.kind === 'file' ? n.bytes : new Uint8Array(0);
    },
    writeFileSync: readOnly,
    mkdirSync: readOnly,
    rmSync: readOnly,
    restoreStatSync: readOnly,
  };
}

/** `fs`'s state as wire bytes; over `maxBytes` (counted as {@link layeredStateBudget}) refused first. */
export function writeLayeredState(fs: DescribableFs, options: { maxBytes: number }): Uint8Array {
  const { nodes, size, charges } = collect(fs);
  if (size + charges > options.maxBytes) throw tooLarge(options.maxBytes);
  const blob = snapshotFs(explicitView(nodes), {
    template: null,
    maxBytes: Number.MAX_SAFE_INTEGER,
  });
  const rows = nodes.filter((n): n is LayerRow => n.kind === 'lazy' || n.kind === 'ref');
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(STATE_MAGIC, 0);
  view.setUint32(8, VERSION, true);
  view.setUint32(12, blob.byteLength, true);
  out.set(blob, STATE_HEAD);
  let o = STATE_HEAD + blob.byteLength;
  view.setUint32(o, rows.length, true);
  o += 4;
  const units = (s: string): void => {
    view.setUint32(o, s.length, true);
    o += 4;
    for (let i = 0; i < s.length; i++, o += 2) view.setUint16(o, s.charCodeAt(i), true);
  };
  for (const r of rows) {
    out[o++] = r.kind === 'lazy' ? LAZY : REF;
    units(r.path);
    units(r.origin);
    for (const t of times4(r.times)) {
      view.setFloat64(o, t, true);
      o += 8;
    }
  }
  return out;
}

const corrupt = (what: string, at: number): FsSnapshotError =>
  new FsSnapshotError('ERR_FS_SNAPSHOT_CORRUPT', `${what} at byte ${at}`);

/**
 * The parts of untrusted state bytes, validated (ADR-0572 §5): the blob by the codec (ADR-0567
 * §5); each row canonical, under an explicit directory, unique (among the rows and the blob), its
 * times in Date range; the whole — bytes + every node's and row's charge — within `maxBytes`.
 */
export function readLayeredState(
  { MemoryFsSync }: Pick<LayeredClasses<unknown>, 'MemoryFsSync'>,
  bytes: Uint8Array,
  options: { maxBytes: number },
): { entries: SnapshotFs; rows: LayerRow[] } {
  const { maxBytes } = options;
  if (!ArrayBuffer.isView(bytes) || Object.prototype.toString.call(bytes) !== '[object Uint8Array]')
    throw new TypeError('the state must be a Uint8Array');
  if (bytes.byteLength > maxBytes) throw tooLarge(maxBytes);
  const length = bytes.byteLength;
  if (length < STATE_HEAD + 4) throw corrupt('truncated', length);
  for (let i = 0; i < 8; i++)
    if (bytes[i] !== STATE_MAGIC[i]) throw corrupt('not a state (magic)', i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  if (view.getUint32(8, true) !== VERSION)
    throw new FsSnapshotError('ERR_FS_SNAPSHOT_VERSION', 'state format version');
  const blobLength = view.getUint32(12, true);
  if (blobLength > length - STATE_HEAD - 4) throw corrupt('truncated blob', STATE_HEAD);
  const entries = new MemoryFsSync();
  restoreFs(entries, bytes.subarray(STATE_HEAD, STATE_HEAD + blobLength), {
    template: null,
    maxBytes,
  });
  let charges = 0;
  // Collected once: a stat of a row's parent counts its children, quadratic in a wide state.
  const dirs = new Set<string>();
  const files = new Set<string>();
  const walk = (dir: string): void => {
    dirs.add(dir);
    charges += entryCost(dir.length, depthOf(dir));
    for (const d of entries.readdirSync(dir)) {
      const p = dir === '/' ? `/${d.name}` : `${dir}/${d.name}`;
      if (d.isDirectory) walk(p);
      else {
        files.add(p);
        charges += entryCost(p.length, depthOf(p));
      }
    }
  };
  walk('/');
  let o = STATE_HEAD + blobLength;
  const count = view.getUint32(o, true);
  o += 4;
  const rows: LayerRow[] = [];
  const seen = new Set<string>();
  const need = (n: number): void => {
    if (n > length - o) throw corrupt('truncated row', o);
  };
  const string = (): string => {
    need(4);
    const units = view.getUint32(o, true);
    o += 4;
    need(2 * units);
    const s = text(view, o, units);
    o += 2 * units;
    return s;
  };
  for (let n = 0; n < count; n++) {
    const at = o;
    need(1);
    const kind = bytes[o++];
    if (kind !== LAZY && kind !== REF) throw corrupt('unknown row kind', at);
    const path = string();
    const origin = string();
    if (!isCanonical(path) || !isCanonical(origin)) throw corrupt('non-canonical row path', at);
    charges += entryCost(path.length, depthOf(path));
    if (length + charges > maxBytes) throw tooLarge(maxBytes);
    if (seen.has(path) || dirs.has(path) || files.has(path)) throw corrupt('duplicate path', at);
    if (!dirs.has(parentOf(path))) throw corrupt('row outside an explicit directory', at);
    seen.add(path);
    need(32);
    const t: number[] = [];
    for (let i = 0; i < 4; i++, o += 8) {
      const v = view.getFloat64(o, true);
      if (!validTime(v)) throw corrupt('time outside the Date range', o);
      t.push(v);
    }
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = t as [number, number, number, number];
    rows.push({
      kind: kind === LAZY ? 'lazy' : 'ref',
      path,
      origin,
      times: { mtimeMs, atimeMs, ctimeMs, birthtimeMs },
    });
  }
  if (o !== length) throw corrupt('bytes after the rows', o);
  if (length + charges > maxBytes) throw tooLarge(maxBytes);
  return { entries, rows };
}

/**
 * Untrusted state bytes as a sandbox over `index` (validated: {@link readLayeredState}; a `lazy`
 * row names a template directory, a `ref` row a template file, each with that entry's times).
 */
export function decodeLayeredState<L>(
  classes: LayeredClasses<L>,
  index: TemplateIndex,
  bytes: Uint8Array,
  options: { maxBytes: number },
): L {
  const { entries, rows } = readLayeredState(classes, bytes, options);
  for (const r of rows) {
    const e = index.get(r.origin);
    const same =
      e !== undefined &&
      e.dir === (r.kind === 'lazy') &&
      e.mtimeMs === r.times.mtimeMs &&
      e.atimeMs === r.times.atimeMs &&
      e.ctimeMs === r.times.ctimeMs &&
      e.birthtimeMs === r.times.birthtimeMs;
    if (!same) throw corrupt(`a row that names no template entry of its kind (${r.path})`, 0);
  }
  return classes.LayeredFsSync.fromWire(index, entries, rows);
}
