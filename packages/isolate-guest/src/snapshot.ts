/**
 * Guest FS snapshot, format v2 (ADR-0567; v2 adds modes and links, ADR-0596): a rifty FS ⇄ one
 * opaque byte string. Reads v1 (no modes: 0o644 / 0o755, no links).
 * Pure JS — `Uint8Array`, `DataView`, `Map`, `Set`, `String.fromCharCode`
 * only — so the same module runs in the bare isolate (bundled into
 * `guest.js`) and in the consumer's Node realm. The reader trusts nothing the
 * writer promises: a snapshot taken after guest code ran comes from the
 * guest's realm.
 */

/** The template a snapshot belongs to (ADR-0567 §4). */
export interface SnapshotTemplate {
  readonly id: string;
  readonly version: string;
}

export interface SnapshotOptions {
  /** Recorded at snapshot; restore requires the same (both `null`, or equal strings). */
  readonly template: SnapshotTemplate | null;
  /**
   * Budget either direction accepts: the blob's bytes + 384 per entry + 8 per
   * code unit of each entry's path + 80 per level of its depth (ADR-0567 §7).
   * Bounds memory (limit under 2 × maxBytes + 16 MiB) and time.
   */
  readonly maxBytes: number;
}

export type FsSnapshotErrorCode =
  | 'ERR_FS_SNAPSHOT_TOO_LARGE'
  | 'ERR_FS_SNAPSHOT_CORRUPT'
  | 'ERR_FS_SNAPSHOT_VERSION'
  | 'ERR_FS_SNAPSHOT_TEMPLATE'
  | 'ERR_FS_SNAPSHOT_UNREPRESENTABLE'
  | 'ERR_FS_SNAPSHOT_INCOMPLETE'
  | 'ERR_FS_SNAPSHOT_NOT_FRESH';

/** A refused snapshot or restore. `message` = `<code>: <fixed text>`; never carries blob bytes. */
export class FsSnapshotError extends Error {
  readonly code: FsSnapshotErrorCode;
  constructor(code: FsSnapshotErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'FsSnapshotError';
    this.code = code;
  }
}

/** The times of an entry, restored verbatim (`ino` is renewed, ADR-0567 §1). */
export interface SnapshotStat {
  readonly mtimeMs: number;
  readonly atimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
}

/** The rifty FS surface the codec uses; `MemoryFsSync` (`@riftydev/vfs`) implements it. */
export interface SnapshotFs {
  readdirSync(
    path: string,
  ): readonly { readonly name: string; readonly isFile: boolean; readonly isDirectory: boolean }[];
  /** A store's: never follows a link (ADR-0596). */
  statSync(path: string): {
    readonly isFile: boolean;
    readonly isDirectory: boolean;
    readonly mtime?: number;
    readonly atime?: number;
    readonly metadata?: {
      readonly ino: number;
      readonly birthtime: number;
      readonly ctime: number;
    };
  };
  readFileBytesSync(path: string): Uint8Array;
  /** `mode` on create, verbatim (no umask). */
  writeFileSync(path: string, data: Uint8Array, mode: number): void;
  mkdirSync(path: string, options: { recursive?: boolean; mode?: number }): void;
  rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
  symlinkSync(target: string, path: string): void;
  chmodSync(path: string, mode: number): void;
  /** Set the four times of an existing entry exactly. */
  restoreStatSync(path: string, stat: SnapshotStat): void;
  /** Every entry, pre-order, siblings in code-unit order, no path resolved (`MemoryFsSync#describe`). */
  describe(visit: (node: SnapshotNode, depth: number) => void): void;
}
/** One entry as a record: a directory or file with its permission bits, or a link and its target. */
export type ExplicitNode =
  | {
      readonly kind: 'dir';
      readonly path: string;
      readonly times: SnapshotStat;
      readonly mode: number;
    }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly times: SnapshotStat;
      readonly mode: number;
      readonly bytes: Uint8Array;
    }
  | {
      readonly kind: 'link';
      readonly path: string;
      readonly times: SnapshotStat;
      readonly target: string;
    };
/** An entry as {@link SnapshotFs.describe} gives it: a directory names its children. */
export type SnapshotNode =
  | (ExplicitNode & { readonly kind: 'dir'; readonly names: readonly string[] })
  | Exclude<ExplicitNode, { readonly kind: 'dir' }>;

const MAGIC = [0x52, 0x49, 0x46, 0x54, 0x59, 0x46, 0x53, 0x00];
/** Written; read: 1 and 2. */
const VERSION = 2;
const DIR = 1;
const FILE = 2;
/** v2 on. */
const LINK = 3;
const END = 0;
/** What rifty created before v2 kept modes (vfs `DEFAULT_FILE_MODE` / `DEFAULT_DIR_MODE`). */
const V1_FILE_MODE = 0o644;
const V1_DIR_MODE = 0o755;
const MAX_MODE = 0o7777;
/** magic + version + template flag. */
const HEADER = 13;
/** kind + path length + four f64 times. */
const RECORD = 37;
/** A directory's or file's permission bits. */
const MODE_BYTES = 2;
/** A link's target length. */
const TARGET_HEAD = 4;
const CRC_BYTES = 4;
/** A blob's encoded size beyond its records: header, end marker, CRC (no template). */
export const BLOB_FRAME = HEADER + 1 + CRC_BYTES;
/**
 * A record's encoded size for a path of `units` code units: a directory's (`file` null), a
 * file's of `file` bytes, or a link's to `target`.
 */
export const recordSize = (units: number, file: number | null, target?: string): number =>
  target === undefined
    ? RECORD + MODE_BYTES + 2 * units + (file === null ? 0 : 8 + file)
    : RECORD + 2 * units + TARGET_HEAD + 2 * target.length;
const MAX_TEMPLATE_UNITS = 0xffff;
/**
 * Longest name V8 hashes by its content: longer strings hash by length alone,
 * so equal-length long names would make every Map of names quadratic (in this
 * decoder and in rifty's directory maps).
 */
const MAX_NAME_UNITS = 16_383;
/**
 * Budget an entry takes from `maxBytes` beyond its bytes: restoring one costs
 * ~670 B of memory at the peak and ~1.2 µs (measured, ADR-0567 §7), so a blob
 * dense in entries stays within ~2 × `maxBytes` like one dense in bytes.
 */
const ENTRY_COST = 384;
/**
 * Budget per code unit of an entry's path: decoding, checking and hashing a
 * long name costs tens of ns a unit (measured, ADR-0567 §7).
 */
const PATH_COST = 8;
/**
 * Budget per level of an entry's depth: each FS call resolves the path from
 * `/` segment by segment (~1 µs a level across restore's calls, measured).
 * With PATH_COST, no tree shape costs more time per budget byte than flat
 * entries (ADR-0567 §7).
 */
const DEPTH_COST = 80;
/** The Date range, ms: a time a `fs.Stats` Date can hold. */
const MAX_TIME = 8.64e15;

export const validTime = (t: number): boolean => Number.isFinite(t) && Math.abs(t) <= MAX_TIME;
const validMode = (mode: number): boolean =>
  Number.isInteger(mode) && mode >= 0 && mode <= MAX_MODE;
/** A target Linux can hold: not empty, no NUL. */
const validTarget = (target: string): boolean => target.length > 0 && !target.includes('\0');

/** A directory entry name the format carries: not empty, `.`, `..`, no `/` or NUL, not overlong. */
export function validName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= MAX_NAME_UNITS &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\0')
  );
}

// CRC-32 (ISO-HDLC, zlib's `crc32`), slicing-by-8: one 8 KiB table built at load.
const CRC_TABLE = new Uint32Array(8 * 256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
for (let n = 0; n < 256; n++) {
  for (let t = 1; t < 8; t++) {
    const prev = CRC_TABLE[(t - 1) * 256 + n] as number;
    CRC_TABLE[t * 256 + n] = (CRC_TABLE[prev & 0xff] as number) ^ (prev >>> 8);
  }
}

function crc32(bytes: Uint8Array, end: number): number {
  const t = CRC_TABLE;
  let c = 0xffffffff;
  let i = 0;
  for (; i + 8 <= end; i += 8) {
    const a =
      c ^
      ((bytes[i] as number) |
        ((bytes[i + 1] as number) << 8) |
        ((bytes[i + 2] as number) << 16) |
        ((bytes[i + 3] as number) << 24));
    c =
      (t[1792 + (a & 0xff)] as number) ^
      (t[1536 + ((a >>> 8) & 0xff)] as number) ^
      (t[1280 + ((a >>> 16) & 0xff)] as number) ^
      (t[1024 + (a >>> 24)] as number) ^
      (t[768 + (bytes[i + 4] as number)] as number) ^
      (t[512 + (bytes[i + 5] as number)] as number) ^
      (t[256 + (bytes[i + 6] as number)] as number) ^
      (t[bytes[i + 7] as number] as number);
  }
  for (; i < end; i++) c = (t[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function checkOptions(options: SnapshotOptions): SnapshotOptions {
  if (typeof options !== 'object' || options === null)
    throw new TypeError('snapshot options must be an object');
  const { template, maxBytes } = options;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new TypeError('snapshot maxBytes must be a positive safe integer');
  if (template !== null) {
    if (typeof template !== 'object' || template === undefined)
      throw new TypeError('snapshot template must be {id, version} or null');
    for (const part of [template.id, template.version]) {
      if (typeof part !== 'string' || part.length === 0 || part.length > MAX_TEMPLATE_UNITS)
        throw new TypeError(
          'snapshot template id and version must be strings of 1..65535 code units',
        );
    }
  }
  return { template, maxBytes };
}

export interface Entry {
  readonly kind: typeof DIR | typeof FILE | typeof LINK;
  readonly path: string;
  readonly stat: SnapshotStat;
  /** A link's: unused. */
  readonly mode: number;
  readonly data: Uint8Array | null;
  readonly target: string | null;
}

export const unrepresentable = (what: string): FsSnapshotError =>
  new FsSnapshotError('ERR_FS_SNAPSHOT_UNREPRESENTABLE', what);

function timesOf(t: SnapshotStat): SnapshotStat {
  const stat = {
    mtimeMs: t.mtimeMs,
    atimeMs: t.atimeMs,
    ctimeMs: t.ctimeMs,
    birthtimeMs: t.birthtimeMs,
  };
  // What the reader refuses, the writer refuses first (ADR-0567 §5).
  for (const t of [stat.mtimeMs, stat.atimeMs, stat.ctimeMs, stat.birthtimeMs])
    if (!validTime(t)) throw unrepresentable('a time outside the Date range or not finite');
  return stat;
}

/**
 * Budget one entry takes beyond its bytes, for a path of `units` code units (ADR-0567 §7); a
 * link's target units are charged as a path's (decoded alike).
 */
export const entryCost = (units: number, depth: number, target?: string): number =>
  ENTRY_COST + PATH_COST * (units + (target?.length ?? 0)) + DEPTH_COST * depth;

/** `node` as a record; what the reader refuses is refused here first (ADR-0567 §5). */
export function entryOf(node: ExplicitNode): Entry {
  const { path } = node;
  const stat = timesOf(node.times);
  if (node.kind === 'link') {
    if (!validTarget(node.target)) throw unrepresentable('a link target empty or holding NUL');
    return { kind: LINK, path, stat, mode: 0o777, data: null, target: node.target };
  }
  if (!validMode(node.mode)) throw unrepresentable('a mode outside 0..0o7777');
  const data = node.kind === 'file' ? node.bytes : null;
  return { kind: data === null ? DIR : FILE, path, stat, mode: node.mode, data, target: null };
}

/** `node`'s record size and budget charge at `depth`. */
export const nodeSize = (node: ExplicitNode): number =>
  recordSize(
    node.path.length,
    node.kind === 'file' ? node.bytes.byteLength : null,
    node.kind === 'link' ? node.target : undefined,
  );
export const nodeCharge = (node: ExplicitNode, depth: number): number =>
  entryCost(node.path.length, depth, node.kind === 'link' ? node.target : undefined);

/** The whole tree of `fs` as one blob (ADR-0567 §1). Throws `ERR_FS_SNAPSHOT_TOO_LARGE` before allocating. */
export function snapshotFs(fs: SnapshotFs, options: SnapshotOptions): Uint8Array {
  const { template, maxBytes } = checkOptions(options);
  try {
    return writeSnapshot(fs, template, maxBytes);
  } catch (error) {
    // An allocation the isolate's memory limit refused: a refusal, not a crash; the FS is untouched.
    if (error instanceof RangeError)
      throw new FsSnapshotError(
        'ERR_FS_SNAPSHOT_TOO_LARGE',
        'out of memory building the snapshot (size the memory limit for 2 × maxBytes + 16 MiB)',
      );
    throw error;
  }
}

/** The codec's budget of `fs`'s tree: the least `maxBytes` its snapshot fits (no template). */
export function snapshotBudget(fs: SnapshotFs, maxBytes = Number.POSITIVE_INFINITY): number {
  let size = BLOB_FRAME;
  let charges = 0;
  fs.describe((node, depth) => {
    if (node.kind === 'dir') {
      for (const child of node.names)
        if (!validName(child))
          throw unrepresentable(
            `a name that is empty, '.', '..', holds '/' or NUL, or exceeds ${MAX_NAME_UNITS} code units`,
          );
    }
    entryOf(node);
    size += nodeSize(node);
    charges += nodeCharge(node, depth);
    if (size + charges > maxBytes)
      throw new FsSnapshotError(
        'ERR_FS_SNAPSHOT_TOO_LARGE',
        `the tree needs more than maxBytes ${maxBytes} (bytes + ${ENTRY_COST} per entry + ${PATH_COST} per path code unit + ${DEPTH_COST} per level of depth)`,
      );
  });
  return size + charges;
}

/** The tree in snapshot order, its encoded size and its charges; over `maxBytes` throws first. */
function walk(
  fs: SnapshotFs,
  template: SnapshotTemplate | null,
  maxBytes: number,
): { entries: Entry[]; size: number; charges: number } {
  let size =
    HEADER +
    (template === null ? 0 : 4 + 2 * (template.id.length + template.version.length)) +
    1 +
    CRC_BYTES;
  // Budget charged beyond the bytes: per entry and per code unit of its path.
  let charges = 0;
  const tooLarge = () =>
    new FsSnapshotError(
      'ERR_FS_SNAPSHOT_TOO_LARGE',
      `the tree needs more than maxBytes ${maxBytes} (bytes + ${ENTRY_COST} per entry + ${PATH_COST} per path code unit + ${DEPTH_COST} per level of depth)`,
    );
  const entries: Entry[] = [];
  // Pre-order, siblings in code-unit order; iterative (no recursion on depth). A directory's
  // names are judged before its own charge, as when it was listed by path.
  fs.describe((node, depth) => {
    entries.push(entryOf(node));
    if (node.kind === 'dir')
      for (const child of node.names)
        if (!validName(child))
          throw unrepresentable(
            `a name that is empty, '.', '..', holds '/' or NUL, or exceeds ${MAX_NAME_UNITS} code units`,
          );
    size += nodeSize(node);
    charges += nodeCharge(node, depth);
    if (size + charges > maxBytes) throw tooLarge();
  });
  return { entries, size, charges };
}

function writeSnapshot(
  fs: SnapshotFs,
  template: SnapshotTemplate | null,
  maxBytes: number,
): Uint8Array {
  const { entries, size } = walk(fs, template, maxBytes);
  const out = new Uint8Array(size);
  encode(entries, template, out);
  return out;
}

/** `entries` (snapshot order) as one blob into `out`, exactly its size. */
export function encode(
  entries: readonly Entry[],
  template: SnapshotTemplate | null,
  out: Uint8Array,
): void {
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  out.set(MAGIC, 0);
  view.setUint32(8, VERSION, true);
  let o = 12;
  const units = (text: string) => {
    for (let i = 0; i < text.length; i++, o += 2) view.setUint16(o, text.charCodeAt(i), true);
  };
  if (template === null) out[o++] = 0;
  else {
    out[o++] = 1;
    for (const part of [template.id, template.version]) {
      view.setUint16(o, part.length, true);
      o += 2;
      units(part);
    }
  }
  for (const { kind, path, stat, mode, data, target } of entries) {
    out[o++] = kind;
    view.setUint32(o, path.length, true);
    o += 4;
    units(path);
    for (const t of [stat.mtimeMs, stat.atimeMs, stat.ctimeMs, stat.birthtimeMs]) {
      view.setFloat64(o, t, true);
      o += 8;
    }
    if (target !== null) {
      view.setUint32(o, target.length, true);
      o += 4;
      units(target);
      continue;
    }
    view.setUint16(o, mode, true);
    o += 2;
    if (data !== null) {
      view.setFloat64(o, data.byteLength, true);
      o += 8;
      out.set(data, o);
      o += data.byteLength;
    }
  }
  out[o++] = END;
  view.setUint32(o, crc32(out, o), true);
}

const corrupt = (what: string, at: number): FsSnapshotError =>
  new FsSnapshotError('ERR_FS_SNAPSHOT_CORRUPT', `${what} at byte ${at}`);

interface Decoded {
  readonly kind: typeof DIR | typeof FILE | typeof LINK;
  readonly path: string;
  readonly stat: SnapshotStat;
  readonly mode: number;
  readonly target: string | null;
  readonly start: number;
  readonly end: number;
}

/** One linear pass over untrusted bytes; nothing an honest writer guarantees is assumed. */
function decode(bytes: Uint8Array, expected: SnapshotTemplate | null, maxBytes: number): Decoded[] {
  const length = bytes.byteLength;
  if (length < 8) throw corrupt('not a snapshot (too short)', 0);
  for (let i = 0; i < 8; i++) if (bytes[i] !== MAGIC[i]) throw corrupt('not a snapshot (magic)', i);
  if (length < 12) throw corrupt('truncated header', length);
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  const version = view.getUint32(8, true);
  // No version 0 was ever released: not a snapshot.
  if (version === 0) throw corrupt('format version 0', 8);
  if (version > VERSION)
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_VERSION',
      `format version ${version}, this reader reads versions 1 to ${VERSION}`,
    );
  if (length < HEADER + 1 + CRC_BYTES) throw corrupt('truncated', length);
  const body = length - CRC_BYTES;
  if (crc32(bytes, body) !== view.getUint32(body, true)) throw corrupt('checksum mismatch', body);
  let o = 12;
  const need = (n: number) => {
    if (n > body - o) throw corrupt('truncated record', o);
  };
  const text = (units: number): string => {
    need(2 * units);
    let s = '';
    const chunk: number[] = [];
    for (let i = 0; i < units; i++, o += 2) {
      chunk.push(view.getUint16(o, true));
      if (chunk.length === 4096) {
        s += String.fromCharCode(...chunk);
        chunk.length = 0;
      }
    }
    return s + String.fromCharCode(...chunk);
  };
  const u16 = (): number => {
    need(2);
    o += 2;
    return view.getUint16(o - 2, true);
  };
  const flag = bytes[o++];
  let template: SnapshotTemplate | null = null;
  if (flag === 1) {
    const id = text(u16());
    template = { id, version: text(u16()) };
  } else if (flag !== 0) throw corrupt('bad template flag', o - 1);
  // The open directories of the pre-order walk, each with its last child name:
  // parent and order checks without a Map keyed by guest strings.
  const open: { path: string; last: string | null }[] = [];
  // Each entry costs memory and time beyond its bytes: per entry, per path unit
  // and per level, all charged before anything is written.
  let charges = 0;
  const charge = (cost: number, at: number) => {
    charges += cost;
    if (length + charges > maxBytes)
      throw new FsSnapshotError(
        'ERR_FS_SNAPSHOT_TOO_LARGE',
        `the snapshot needs more than maxBytes ${maxBytes} (bytes + ${ENTRY_COST} per entry + ${PATH_COST} per path code unit + ${DEPTH_COST} per level of depth) at byte ${at}`,
      );
  };
  const out: Decoded[] = [];
  for (;;) {
    need(1);
    const at = o;
    const kind = bytes[o++] as number;
    if (kind === END) break;
    if (kind !== DIR && kind !== FILE && (kind !== LINK || version < 2))
      throw corrupt('unknown entry kind', at);
    need(4);
    const units = view.getUint32(o, true);
    o += 4;
    // Charge the entry and its path before the path is decoded or split: a
    // record the budget refuses allocates nothing (depth is charged once known).
    need(2 * units);
    charge(entryCost(units, 0), at);
    const path = text(units);
    if (out.length === 0) {
      if (path !== '/' || kind !== DIR)
        throw corrupt('the first entry is not the root directory', at);
    } else {
      if (!isCanonical(path)) throw corrupt('non-canonical path', at);
      const cut = path.lastIndexOf('/');
      const parent = cut === 0 ? '/' : path.slice(0, cut);
      while (open.length > 0 && (open[open.length - 1] as { path: string }).path !== parent)
        open.pop();
      const frame = open[open.length - 1];
      if (frame === undefined) throw corrupt('entry outside its parent directory', at);
      const name = path.slice(cut + 1);
      // Strictly increasing names per directory: duplicates and disorder alike.
      if (frame.last !== null && !(name > frame.last))
        throw corrupt('duplicate or out-of-order name', at);
      frame.last = name;
      charge(DEPTH_COST * open.length, at);
    }
    need(32);
    const times: number[] = [];
    for (let i = 0; i < 4; i++, o += 8) {
      const t = view.getFloat64(o, true);
      if (!validTime(t)) throw corrupt('time outside the Date range', o);
      times.push(t);
    }
    let mode = kind === DIR ? V1_DIR_MODE : V1_FILE_MODE;
    let target: string | null = null;
    if (kind === LINK) {
      need(TARGET_HEAD);
      const targetUnits = view.getUint32(o, true);
      o += TARGET_HEAD;
      // Charged before it is decoded, as a path.
      need(2 * targetUnits);
      charge(PATH_COST * targetUnits, at);
      target = text(targetUnits);
      if (!validTarget(target)) throw corrupt('a link target empty or holding NUL', at);
    } else if (version >= 2) {
      need(MODE_BYTES);
      mode = view.getUint16(o, true);
      if (mode > MAX_MODE) throw corrupt('bad mode', o);
      o += MODE_BYTES;
    }
    let start = 0;
    let end = 0;
    if (kind === FILE) {
      need(8);
      const size = view.getFloat64(o, true);
      // −0 would restore as +0: a blob the writer never makes, refused for byte-exact determinism.
      if (!Number.isSafeInteger(size) || size < 0 || Object.is(size, -0))
        throw corrupt('bad file size', o);
      o += 8;
      // A size past the end leaves `o` past it: the next read or the end check refuses.
      start = o;
      o += size;
      end = o;
    }
    if (kind === DIR) open.push({ path, last: null });
    const [mtimeMs, atimeMs, ctimeMs, birthtimeMs] = times as [number, number, number, number];
    const stat = { mtimeMs, atimeMs, ctimeMs, birthtimeMs };
    out.push({ kind, path, stat, mode, target, start, end });
  }
  if (out.length === 0) throw corrupt('no root entry', o - 1);
  if (o !== body) throw corrupt('bytes after the end marker', o);
  const same =
    template === null || expected === null
      ? template === expected
      : template.id === expected.id && template.version === expected.version;
  if (!same)
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_TEMPLATE',
      'the snapshot belongs to another template',
    );
  return out;
}

/** Absolute, not `/`, no empty / `.` / `..` / overlong segment, no NUL. */
export function isCanonical(path: string): boolean {
  if (path.length < 2 || path.charCodeAt(0) !== 0x2f || path.includes('\0')) return false;
  for (const segment of path.slice(1).split('/'))
    if (segment === '' || segment === '.' || segment === '..' || segment.length > MAX_NAME_UNITS)
      return false;
  return true;
}

/**
 * Replace the whole tree of `fs` with the blob's. Validates every byte first:
 * a refused blob leaves `fs` as it was (ADR-0567 §5–§6).
 */
export function restoreFs(fs: SnapshotFs, bytes: Uint8Array, options: SnapshotOptions): void {
  const { template, maxBytes } = checkOptions(options);
  // Any realm's Uint8Array (a Buffer included): the tag, not `instanceof`.
  if (!ArrayBuffer.isView(bytes) || Object.prototype.toString.call(bytes) !== '[object Uint8Array]')
    throw new TypeError('restoreFs bytes must be a Uint8Array');
  if (bytes.byteLength > maxBytes)
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_TOO_LARGE',
      `${bytes.byteLength} bytes > maxBytes ${maxBytes}`,
    );
  const entries = decode(bytes, template, maxBytes);
  // From here the old tree is going: a failure (memory) leaves `fs` partial.
  try {
    for (const { name } of fs.readdirSync('/'))
      fs.rmSync(`/${name}`, { recursive: true, force: true });
    fs.chmodSync('/', (entries[0] as Decoded).mode);
    for (let i = 1; i < entries.length; i++) {
      const { kind, path, mode, target, start, end } = entries[i] as Decoded;
      if (kind === DIR) fs.mkdirSync(path, { recursive: false, mode });
      else if (kind === LINK) fs.symlinkSync(target as string, path);
      else {
        // An owned copy (`Buffer#slice` would be a view): a view pins the whole blob.
        const data = new Uint8Array(end - start);
        data.set(bytes.subarray(start, end));
        fs.writeFileSync(path, data, mode);
      }
    }
    for (const { path, stat } of entries) fs.restoreStatSync(path, stat);
  } catch {
    throw new FsSnapshotError(
      'ERR_FS_SNAPSHOT_INCOMPLETE',
      'restore failed while writing: the FS is partial and must be discarded',
    );
  }
}
