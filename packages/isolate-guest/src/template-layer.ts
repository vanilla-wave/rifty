/**
 * A sandbox template as one immutable layer (ADR-0572 §1, §5): the template pack (its index and
 * file bytes in one buffer, built once by the consumer, copied once into each run's isolate) and
 * the state of a `LayeredFsSync` on the consumer ↔ worker wire — an ADR-0567 blob of its
 * explicit nodes and a row per node untouched from its template entry. Pack and state are v2
 * (modes and links, ADR-0596); both live in one process, never kept, so neither reads v1. Pure JS (`Uint8Array`,
 * `DataView`, `Map`, `String.fromCharCode`), so it runs in the bare isolate and in the consumer.
 * The reader trusts no state: one taken after guest code ran comes from the guest's realm.
 */
import {
  BLOB_FRAME,
  type Entry,
  type ExplicitNode,
  FsSnapshotError,
  type SnapshotFs,
  type SnapshotStat,
  encode,
  entryCost,
  entryOf,
  isCanonical,
  nodeCharge,
  nodeSize,
  recordSize,
  restoreFs,
  unrepresentable,
  validName,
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
  /** Permission bits (a link's 0o777). */
  readonly mode: number;
  /** A link's target. */
  readonly link?: string;
  readonly size?: number;
  readonly readBytes?: () => Uint8Array;
  readonly readRange?: (position: number, length: number) => Uint8Array;
}
export interface TemplateIndex {
  get(path: string): TemplateEntry | undefined;
  children(path: string): readonly string[];
  entries?(path: string): readonly (readonly [string, TemplateEntry])[];
  /** What the entry at `origin`, its subtree included, adds to a snapshot's budget (ADR-0567 §7) at `path`. */
  weight(origin: string, path: string): number;
  /** The longest path, code units: no origin is longer. */
  readonly longest: number;
  /** The most a state's wire bytes and charges exceed its count ({@link layeredStateBudget}) by: one row a template entry. */
  readonly slack: number;
}
export interface LayerRow {
  readonly kind: 'lazy' | 'ref';
  readonly path: string;
  readonly origin: string;
  readonly times: EntryTimes;
}
export type DescribedNode = ExplicitNode | LayerRow;
/** What the state is read from. */
export interface DescribableFs {
  describe(visit: (node: DescribedNode, depth: number) => void): void;
}
/** What `fromWire` reads of the explicit nodes besides {@link SnapshotFs}. */
export interface ExplicitFs {
  lstatSync(path: string): ReturnType<SnapshotFs['statSync']> & {
    readonly isSymbolicLink?: boolean;
    readonly mode?: number;
  };
  readlinkSync(path: string): string;
}
/** `LayeredFsSync`'s rebuild and the empty FS its explicit nodes are restored into. */
export interface LayeredClasses<L> {
  readonly MemoryFsSync: new () => SnapshotFs & ExplicitFs;
  readonly LayeredFsSync: {
    fromWire(
      index: TemplateIndex,
      explicit: SnapshotFs & ExplicitFs,
      rows: readonly LayerRow[],
    ): L | null;
  };
}

const PACK_MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x54, 0x50, 0x4c]; // RIFTYTPL
const STATE_MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x4c, 0x59, 0x52]; // RIFTYLYR
const VERSION = 2;
const DIR = 1;
const FILE = 2;
const LINK = 3;
const LAZY = 1;
const REF = 2;
/** magic + version + blob length. */
const STATE_HEAD = 16;
/** magic + version + entry count + longest path + slack. */
const PACK_HEAD = 32;
/** kind + mode + path length + four f64 times + two f64. */
const PACK_RECORD = 55;
/** kind + two path lengths + four f64 times. */
const ROW = 41;

export interface PackEntry {
  readonly path: string;
  readonly dir: boolean;
  readonly bytes?: Uint8Array;
  readonly times: EntryTimes;
  /** Default: a create's (0o755 a directory, 0o644 a file). */
  readonly mode?: number;
  /** A link's target (`dir` false, no `bytes`). */
  readonly link?: string;
}

const isRow = (n: DescribedNode): n is LayerRow => n.kind === 'lazy' || n.kind === 'ref';
const times4 = (t: EntryTimes): number[] => [t.mtimeMs, t.atimeMs, t.ctimeMs, t.birthtimeMs];

const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/';
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

function depthOf(p: string): number {
  if (p === '/') return 0;
  let n = 0;
  for (let at = p.indexOf('/'); at !== -1; at = p.indexOf('/', at + 1)) n++;
  return n;
}
/** What one entry adds to a snapshot's budget (ADR-0567 §7); `size` null: a directory or a link. */
const ownCost = (path: string, size: number | null, link?: string): number =>
  recordSize(path.length, size, link) + entryCost(path.length, depthOf(path), link);

/**
 * A template's pack: magic, version, entry count, longest path, slack, then per entry kind, mode,
 * path (UTF-16 code units), four times and two numbers — a file's offset and size in the bytes that
 * follow the records, a link's offset and target units there (UTF-16), a directory's subtree as
 * {@link TemplateIndex.weight} needs it (entries, budget). `entries`: parents before their children.
 */
export function packTemplate(entries: readonly PackEntry[]): Uint8Array {
  let records = PACK_HEAD;
  let data = 0;
  let longest = 0;
  let slack = STATE_HEAD + 4;
  const trees = new Map<string, { n: number; cost: number }>();
  // One parent string per entry: a long path is hashed once, not at each lookup.
  const ups = entries.map((e) => parentOf(e.path));
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i] as PackEntry;
    const size = e.link === undefined ? (e.bytes?.byteLength ?? 0) : 2 * e.link.length;
    records += PACK_RECORD + 2 * e.path.length;
    if (!e.dir) data += size;
    longest = Math.max(longest, e.path.length);
    slack += ROW - recordSize(0, null) + 2 * e.path.length;
    const own = trees.get(e.path) ?? { n: 0, cost: 0 };
    own.n += 1;
    own.cost += ownCost(e.path, e.dir || e.link !== undefined ? null : size, e.link);
    trees.set(e.path, own);
    if (e.path === '/') continue;
    const parent = ups[i] as string;
    const up = trees.get(parent) ?? { n: 0, cost: 0 };
    up.n += own.n;
    up.cost += own.cost;
    trees.set(parent, up);
  }
  const out = new Uint8Array(records + data);
  const view = new DataView(out.buffer);
  out.set(PACK_MAGIC, 0);
  view.setUint32(8, VERSION, true);
  view.setUint32(12, entries.length, true);
  view.setFloat64(16, longest, true);
  view.setFloat64(24, slack, true);
  let o = PACK_HEAD;
  let at = 0;
  // Where each written path's units start: a child's copies its parent's, then adds its name.
  const written = new Map<string, number>();
  for (const [n, e] of entries.entries()) {
    out[o++] = e.dir ? DIR : e.link === undefined ? FILE : LINK;
    view.setUint16(o, e.mode ?? (e.dir ? 0o755 : 0o644), true);
    o += 2;
    view.setUint32(o, e.path.length, true);
    o += 4;
    const parent = ups[n] as string;
    const from = written.get(parent);
    let i = 0;
    if (from !== undefined && e.path !== '/' && e.path.startsWith(parent)) {
      out.copyWithin(o, from, from + 2 * parent.length);
      i = parent.length;
    }
    written.set(e.path, o);
    for (o += 2 * i; i < e.path.length; i++, o += 2) view.setUint16(o, e.path.charCodeAt(i), true);
    for (const t of times4(e.times)) {
      view.setFloat64(o, t, true);
      o += 8;
    }
    const tree = trees.get(e.path) as { n: number; cost: number };
    const bytes = e.bytes ?? new Uint8Array(0);
    const link = e.link;
    view.setFloat64(o, e.dir ? tree.n : at, true);
    view.setFloat64(o + 8, e.dir ? tree.cost : (link?.length ?? bytes.byteLength), true);
    o += 16;
    if (e.dir) continue;
    if (link === undefined) {
      out.set(bytes, records + at);
      at += bytes.byteLength;
    } else
      for (let i = 0; i < link.length; i++, at += 2)
        view.setUint16(records + at, link.charCodeAt(i), true);
  }
  return out;
}

const NativeBuffer =
  typeof globalThis.Buffer === 'function' && 'allocUnsafeSlow' in globalThis.Buffer
    ? globalThis.Buffer
    : undefined;

/** UTF-16 code units at `o` as a string, in chunks (preserves lone surrogates, no spread of long paths). */
const CHUNK_U16 = new Uint16Array(4096);
function text(view: DataView, o: number, units: number): string {
  if (units === 0) return '';
  if (NativeBuffer !== undefined) {
    return NativeBuffer.from(view.buffer, view.byteOffset + o, units * 2).toString('utf16le');
  }
  let s = '';
  let i = 0;
  while (i < units) {
    const n = Math.min(4096, units - i);
    for (let j = 0; j < n; j++) CHUNK_U16[j] = view.getUint16(o + 2 * (i + j), true);
    s += String.fromCharCode(...(n === 4096 ? CHUNK_U16 : CHUNK_U16.subarray(0, n)));
    i += n;
  }
  return s;
}

/**
 * The index of a pack its own consumer built. File bytes are views into `pack`: a copy would hold
 * every template twice, and a typed array cannot be frozen. Nothing hands one out: a host op returns
 * a copy, the guest's `fs` too, and an isolate has its own pack.
 */
export function templateIndex(pack: Uint8Array): TemplateIndex {
  const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  for (let i = 0; i < 8; i++)
    if (pack[i] !== PACK_MAGIC[i]) throw new TypeError('templateIndex: not a template pack');
  if (view.getUint32(8, true) !== VERSION) throw new TypeError('templateIndex: pack version');
  const count = view.getUint32(12, true);
  const entries = new Map<string, TemplateEntry>();
  const kids = new Map<string, string[]>();
  const trees = new Map<string, { n: number; cost: number }>();
  const files: {
    path: string;
    kind: number;
    mode: number;
    a: number;
    b: number;
    t: number[];
  }[] = [];
  let o = PACK_HEAD;
  for (let n = 0; n < count; n++) {
    const kind = pack[o++] as number;
    const mode = view.getUint16(o, true);
    o += 2;
    const units = view.getUint32(o, true);
    o += 4;
    const path = text(view, o, units);
    o += 2 * units;
    const t = [0, 1, 2, 3].map((i) => view.getFloat64(o + 8 * i, true));
    o += 32;
    files.push({
      path,
      kind,
      mode,
      a: view.getFloat64(o, true),
      b: view.getFloat64(o + 8, true),
      t,
    });
    o += 16;
  }
  const data = o;
  const empty = new Uint8Array(0);
  for (const { path, kind, mode, a, b, t } of files) {
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = t as [number, number, number, number];
    const dir = kind === DIR;
    const times = { mtimeMs, atimeMs, ctimeMs, birthtimeMs };
    entries.set(
      path,
      kind === LINK
        ? { dir, bytes: empty, mode: 0o777, link: text(view, data + a, b), ...times }
        : { dir, bytes: dir ? empty : pack.subarray(data + a, data + a + b), mode, ...times },
    );
    if (dir) {
      trees.set(path, { n: a, cost: b });
      if (!kids.has(path)) kids.set(path, []);
    }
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
  return finishTemplateIndex(view, entries, kids, trees);
}

function finishTemplateIndex(
  view: DataView,
  entries: Map<string, TemplateEntry>,
  kids: Map<string, string[]>,
  trees: Map<string, { n: number; cost: number }>,
): TemplateIndex {
  const none: readonly string[] = [];
  return {
    get: (p) => entries.get(p),
    children: (p) => kids.get(p) ?? none,
    weight(origin, path) {
      const tree = trees.get(origin);
      // Every path in it changes by the same prefix: what each entry there costs more or less.
      const moved = ownCost(path, null) - ownCost(origin, null);
      if (tree !== undefined) return tree.cost + tree.n * moved;
      const e = entries.get(origin) as TemplateEntry;
      return ownCost(path, e.link === undefined ? e.bytes.byteLength : null, e.link);
    },
    longest: view.getFloat64(16, true),
    slack: view.getFloat64(24, true),
  };
}

const yieldTurn = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve);
    else setTimeout(resolve, 0);
  });

/**
 * Cooperative async version of {@link templateIndex}: yields to the event loop every `yieldEvery`
 * records/entries/directories so indexing a large cold pack on a shared worker never starves
 * neighbouring timers, cancellation, or the RSS watchdog.
 */
export async function templateIndexAsync(
  pack: Uint8Array,
  yieldEvery = 256,
): Promise<TemplateIndex> {
  const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
  for (let i = 0; i < 8; i++)
    if (pack[i] !== PACK_MAGIC[i]) throw new TypeError('templateIndex: not a template pack');
  if (view.getUint32(8, true) !== VERSION) throw new TypeError('templateIndex: pack version');
  const count = view.getUint32(12, true);
  const entries = new Map<string, TemplateEntry>();
  const kids = new Map<string, string[]>();
  const trees = new Map<string, { n: number; cost: number }>();
  const files: {
    path: string;
    kind: number;
    mode: number;
    a: number;
    b: number;
    t: number[];
  }[] = [];
  let o = PACK_HEAD;
  for (let n = 0; n < count; n++) {
    if (n > 0 && n % yieldEvery === 0) await yieldTurn();
    const kind = pack[o++] as number;
    const mode = view.getUint16(o, true);
    o += 2;
    const units = view.getUint32(o, true);
    o += 4;
    const path = text(view, o, units);
    o += 2 * units;
    const t = [0, 1, 2, 3].map((i) => view.getFloat64(o + 8 * i, true));
    o += 32;
    files.push({
      path,
      kind,
      mode,
      a: view.getFloat64(o, true),
      b: view.getFloat64(o + 8, true),
      t,
    });
    o += 16;
  }
  const data = o;
  const empty = new Uint8Array(0);
  for (let n = 0; n < files.length; n++) {
    if (n > 0 && n % yieldEvery === 0) await yieldTurn();
    const { path, kind, mode, a, b, t } = files[n] as (typeof files)[number];
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = t as [number, number, number, number];
    const dir = kind === DIR;
    const times = { mtimeMs, atimeMs, ctimeMs, birthtimeMs };
    entries.set(
      path,
      kind === LINK
        ? { dir, bytes: empty, mode: 0o777, link: text(view, data + a, b), ...times }
        : { dir, bytes: dir ? empty : pack.subarray(data + a, data + a + b), mode, ...times },
    );
    if (dir) {
      trees.set(path, { n: a, cost: b });
      if (!kids.has(path)) kids.set(path, []);
    }
    if (path === '/') continue;
    const parent = parentOf(path);
    let list = kids.get(parent);
    if (list === undefined) {
      list = [];
      kids.set(parent, list);
    }
    list.push(nameOf(path));
  }
  let ops = 0;
  for (const list of kids.values()) {
    let sorted = true;
    for (let i = 1; i < list.length; i++) {
      if ((list[i - 1] as string) > (list[i] as string)) {
        sorted = false;
        break;
      }
      if (++ops % yieldEvery === 0) await yieldTurn();
    }
    if (!sorted) {
      // Cooperative bottom-up merge sort so a single wide unsorted directory never stalls a turn.
      const n = list.length;
      const scratch = new Array<string>(n);
      for (let width = 1; width < n; width *= 2) {
        for (let left = 0; left < n; left += 2 * width) {
          const mid = Math.min(left + width, n);
          const right = Math.min(left + 2 * width, n);
          let i = left;
          let j = mid;
          let k = left;
          while (i < mid && j < right) {
            const a = list[i] as string;
            const b = list[j] as string;
            if (a <= b) {
              scratch[k++] = a;
              i++;
            } else {
              scratch[k++] = b;
              j++;
            }
            if (++ops >= yieldEvery) {
              ops = 0;
              await yieldTurn();
            }
          }
          while (i < mid) {
            scratch[k++] = list[i++] as string;
            if (++ops >= yieldEvery) {
              ops = 0;
              await yieldTurn();
            }
          }
          while (j < right) {
            scratch[k++] = list[j++] as string;
            if (++ops >= yieldEvery) {
              ops = 0;
              await yieldTurn();
            }
          }
          for (let m = left; m < right; m++) {
            list[m] = scratch[m] as string;
            if (++ops >= yieldEvery) {
              ops = 0;
              await yieldTurn();
            }
          }
        }
      }
    } else if (++ops >= yieldEvery) {
      ops = 0;
      await yieldTurn();
    }
  }
  return finishTemplateIndex(view, entries, kids, trees);
}

const tooLarge = (maxBytes: number): FsSnapshotError =>
  new FsSnapshotError(
    'ERR_FS_SNAPSHOT_TOO_LARGE',
    `the state needs more than maxBytes ${maxBytes} (bytes + 384 per entry or row + 8 per path code unit + 80 per level of depth)`,
  );

/** The state in describe order and its wire size; its bytes + a charge per node and row over `maxBytes` is refused as it is met. */
function collect(fs: DescribableFs, maxBytes: number): { nodes: DescribedNode[]; size: number } {
  const nodes: DescribedNode[] = [];
  let size = STATE_HEAD + BLOB_FRAME + 4;
  let charges = 0;
  fs.describe((n, depth) => {
    nodes.push(n);
    if (isRow(n)) {
      size += ROW + 2 * (n.path.length + n.origin.length);
      charges += entryCost(n.path.length, depth);
    } else {
      size += nodeSize(n);
      charges += nodeCharge(n, depth);
    }
    if (size + charges > maxBytes) throw tooLarge(maxBytes);
  });
  return { nodes, size };
}

/**
 * The state cap's count of `fs`: what `snapshotBudget` says of the same tree without a template
 * (ADR-0567 §7) — an untouched template entry counts what it would as the sandbox's own, so a call
 * over a template is refused exactly when it was before the layer. Never an encode, and never a
 * walk of what a row stands for.
 */
export function layeredStateBudget(fs: DescribableFs, index: TemplateIndex): number {
  let n = BLOB_FRAME;
  fs.describe((d, depth) => {
    if (isRow(d)) n += index.weight(d.origin, d.path);
    else n += nodeSize(d) + nodeCharge(d, depth);
  });
  return n;
}

/**
 * `fs`'s state as wire bytes, written in place: one buffer of exactly its size. Over `maxBytes`
 * (its bytes + a charge per node and row) refused first; what the reader refuses is refused here.
 */
export function writeLayeredState(fs: DescribableFs, options: { maxBytes: number }): Uint8Array {
  const { nodes, size } = collect(fs, options.maxBytes);
  const entries: Entry[] = [];
  const rows: LayerRow[] = [];
  let blobSize = BLOB_FRAME;
  for (const n of nodes) {
    if (n.path !== '/' && !validName(nameOf(n.path)))
      throw unrepresentable("a name that is empty, '.', '..', holds '/' or NUL, or is too long");
    if (isRow(n)) {
      rows.push(n);
      continue;
    }
    blobSize += nodeSize(n);
    entries.push(entryOf(n));
  }
  let out: Uint8Array;
  try {
    out = new Uint8Array(size);
  } catch (error) {
    // An allocation the isolate's memory limit refused: a refusal, not a crash (as `snapshotFs`).
    if (error instanceof RangeError) throw tooLarge(options.maxBytes);
    throw error;
  }
  const view = new DataView(out.buffer);
  out.set(STATE_MAGIC, 0);
  view.setUint32(8, VERSION, true);
  view.setUint32(12, blobSize, true);
  encode(entries, null, out.subarray(STATE_HEAD, STATE_HEAD + blobSize));
  let o = STATE_HEAD + blobSize;
  view.setUint32(o, rows.length, true);
  o += 4;
  const units = (t: string): void => {
    view.setUint32(o, t.length, true);
    o += 4;
    for (let i = 0; i < t.length; i++, o += 2) view.setUint16(o, t.charCodeAt(i), true);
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
 * The parts of untrusted state bytes, validated (ADR-0572 §5): each row canonical, naming a template
 * entry of its kind with that entry's times; the blob by the codec (ADR-0567 §5). `maxBytes` bounds
 * the count ({@link layeredStateBudget}) and, with the index's `slack`, the bytes. One rule:
 * nothing is decoded before it is counted — a path's units as a row's charge before its text is
 * read, an origin no longer than the template's longest path, then the row as what it stands for,
 * and the blob within what the rows leave — so a refused state costs a pass over its bytes.
 */
export function readLayeredState(
  { MemoryFsSync }: Pick<LayeredClasses<unknown>, 'MemoryFsSync'>,
  index: TemplateIndex,
  bytes: Uint8Array,
  options: { maxBytes: number },
): { entries: SnapshotFs & ExplicitFs; rows: LayerRow[] } {
  const { maxBytes } = options;
  if (!ArrayBuffer.isView(bytes) || Object.prototype.toString.call(bytes) !== '[object Uint8Array]')
    throw new TypeError('the state must be a Uint8Array');
  const length = bytes.byteLength;
  if (length > maxBytes + index.slack) throw tooLarge(maxBytes);
  if (length < STATE_HEAD + 4) throw corrupt('truncated', length);
  for (let i = 0; i < 8; i++)
    if (bytes[i] !== STATE_MAGIC[i]) throw corrupt('not a state (magic)', i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  if (view.getUint32(8, true) !== VERSION)
    throw new FsSnapshotError('ERR_FS_SNAPSHOT_VERSION', 'state format version');
  const blobLength = view.getUint32(12, true);
  if (blobLength > length - STATE_HEAD - 4) throw corrupt('truncated blob', STATE_HEAD);
  let o = STATE_HEAD + blobLength;
  const count = view.getUint32(o, true);
  o += 4;
  const rows: LayerRow[] = [];
  const origins = new Set<string>();
  let counted = blobLength;
  const need = (n: number): void => {
    if (n > length - o) throw corrupt('truncated row', o);
  };
  const units = (): number => {
    need(4);
    o += 4;
    const n = view.getUint32(o - 4, true);
    need(2 * n);
    return n;
  };
  const string = (n: number): string => {
    o += 2 * n;
    return text(view, o - 2 * n, n);
  };
  for (let n = 0; n < count; n++) {
    const at = o;
    need(1);
    const kind = bytes[o++];
    if (kind !== LAZY && kind !== REF) throw corrupt('unknown row kind', at);
    const pathUnits = units();
    if (counted + recordSize(pathUnits, null) + entryCost(pathUnits, 0) > maxBytes)
      throw tooLarge(maxBytes);
    const path = string(pathUnits);
    const originUnits = units();
    if (originUnits > index.longest) throw corrupt('an origin longer than any template path', at);
    const origin = string(originUnits);
    if (!isCanonical(path) || !isCanonical(origin)) throw corrupt('non-canonical row path', at);
    need(32);
    const t: number[] = [];
    for (let i = 0; i < 4; i++, o += 8) {
      const v = view.getFloat64(o, true);
      if (!validTime(v)) throw corrupt('time outside the Date range', o);
      t.push(v);
    }
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = t as [number, number, number, number];
    const times = { mtimeMs, atimeMs, ctimeMs, birthtimeMs };
    const e = index.get(origin);
    if (
      e === undefined ||
      e.link !== undefined ||
      e.dir !== (kind === LAZY) ||
      times4(e).some((v, i) => v !== t[i])
    )
      throw corrupt('a row that names no template entry of its kind', at);
    // One row a template entry: what the count admits the writer can write (the index's `slack`).
    if (origins.has(origin)) throw corrupt('a second row of one template entry', at);
    origins.add(origin);
    counted += index.weight(origin, path);
    if (counted > maxBytes) throw tooLarge(maxBytes);
    rows.push({ kind: kind === LAZY ? 'lazy' : 'ref', path, origin, times });
  }
  if (o !== length) throw corrupt('bytes after the rows', o);
  const entries = new MemoryFsSync();
  restoreFs(entries, bytes.subarray(STATE_HEAD, STATE_HEAD + blobLength), {
    template: null,
    maxBytes: maxBytes - (counted - blobLength),
  });
  return { entries, rows };
}

/** Untrusted state bytes as a sandbox over `index`: {@link readLayeredState}, each row in its place. */
export function decodeLayeredState<L>(
  classes: LayeredClasses<L>,
  index: TemplateIndex,
  bytes: Uint8Array,
  options: { maxBytes: number },
): L {
  const { entries, rows } = readLayeredState(classes, index, bytes, options);
  const fs = classes.LayeredFsSync.fromWire(index, entries, rows);
  if (fs === null) throw corrupt('a row with no place in the state', 0);
  return fs;
}
