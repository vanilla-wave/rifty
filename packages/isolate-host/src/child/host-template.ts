/**
 * Worker-side lazy host-backed template layer + async-warmed trusted CJS transform cache.
 *
 * Each template pack is stored once in the worker (`heldBytes`) and parsed lazily on the first
 * sandbox run that actually uses it (so dummy packs in RSS tests never fail on receipt).
 * Isolates receive synchronous callbacks (`meta`, `dir`, `read`, `readRange`, `weight`, `cjs`)
 * instead of an 84 MiB pack copy + full index parse per run.
 *
 * Security & control-thread hygiene:
 * - All callbacks validate guest arguments and strip worker stacks (identical to `bridge.ts`).
 * - `dirCache` caches only verified template directories (`index.get(path)?.dir`).
 * - `cjs` is strictly an O(1) `Map.get` lookup (never parses synchronously on the worker control
 *   thread). Cache misses enqueue immutable template origins into a bounded worker-wide async
 *   warmer (`setImmediate`, 1 file ≤ 64 KiB per tick) and cold template indexing yields
 *   cooperatively (`templateIndexAsync`), keeping control-thread work bounded per turn.
 * - Retained keys, strings, and entry overhead are charged against worker-wide bounds across all
 *   templates; cache keys depend only on `(scope, origin)` (renaming a file never adds keys).
 */
import { type templateIndex, templateIndexAsync } from '@riftydev/isolate-guest';
import {
  type CachedCjsTransform,
  detectJavaScriptKind,
  isIsolatedCjsBody,
  transformCjsSource,
} from '@riftydev/runtime-js/internal';
import ivm from 'isolated-vm';

type TemplateIndex = ReturnType<typeof templateIndex>;
type DirRow = readonly (string | number | boolean | null)[];

const utf8KeepingBom = new TextDecoder('utf-8', { ignoreBOM: true });
const EMPTY_ARRAY: DirRow = [];

/** Worker-wide bounds across all templates (entries, retained bytes, max per-file size, warm queue). */
const MAX_TOTAL_CJS_ENTRIES = 8192;
const MAX_TOTAL_CJS_BYTES = 4 * 1024 * 1024;
const MAX_CJS_FILE_BYTES = 64 * 1024;
const MAX_WARM_QUEUE = 1024;
const ENTRY_OVERHEAD_BYTES = 256;

const refusals = new WeakSet<object>();
function refuse(message: string): never {
  const error = new TypeError(`isolate-host template: ${message}`);
  error.stack = `TypeError: ${error.message}`;
  refusals.add(error);
  throw error;
}
function guard<A extends unknown[], R>(name: string, fn: (...args: A) => R): (...args: A) => R {
  return (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      if (refusals.has(error as object)) throw error;
      return refuse(`${name} failed`);
    }
  };
}

interface ParsedTemplate {
  readonly index: TemplateIndex;
  readonly dirCache: Map<string, DirRow>;
  readonly cjsCache: Map<string, CachedCjsTransform | null>;
}

export interface StoredTemplate {
  readonly pack: Uint8Array;
  parsed?: ParsedTemplate;
  parsing?: Promise<ParsedTemplate>;
}

interface WarmItem {
  readonly parsed: ParsedTemplate;
  readonly origin: string;
  readonly scope: 'commonjs' | undefined;
  readonly cacheKey: string;
  readonly queueKey: string;
}

let totalCjsEntries = 0;
let totalCjsBytes = 0;
let nextTemplateId = 1;
const templateIds = new WeakMap<ParsedTemplate, number>();
const warmQueue: WarmItem[] = [];
const queuedKeys = new Set<string>();
let warmScheduled = false;
let warmState: () => 'run' | 'pause' | 'stop' = () => 'run';

async function getParsed(stored: StoredTemplate): Promise<ParsedTemplate> {
  if (stored.parsed !== undefined) return stored.parsed;
  if (stored.parsing === undefined) {
    stored.parsing = templateIndexAsync(stored.pack)
      .then((index) => {
        const parsed: ParsedTemplate = {
          index,
          dirCache: new Map(),
          cjsCache: new Map(),
        };
        templateIds.set(parsed, nextTemplateId++);
        stored.parsed = parsed;
        stored.parsing = undefined;
        return parsed;
      })
      .catch((error) => {
        stored.parsing = undefined;
        throw error;
      });
  }
  return stored.parsing;
}

const stripShebang = (text: string): string =>
  text.charCodeAt(0) === 0x23 && text.charCodeAt(1) === 0x21 ? text.replace(/^#![^\n]*/, '') : text;

function classifyAndTransformTemplateJs(
  bytes: Uint8Array,
  origin: string,
  scopeType: string | undefined,
): CachedCjsTransform | null {
  const kept = utf8KeepingBom.decode(bytes);
  const hasBom = kept.charCodeAt(0) === 0xfeff;
  const raw = hasBom ? kept.slice(1) : kept;
  const compiledSource = stripShebang(raw);
  let alreadyIsolated = false;
  if (scopeType !== 'commonjs') {
    if (isIsolatedCjsBody(compiledSource)) {
      alreadyIsolated = !hasBom;
    } else if (detectJavaScriptKind(scopeType, compiledSource, true) === 'esm') {
      return { kind: 'esm' };
    }
  }
  try {
    return transformCjsSource(stripShebang(kept), origin, alreadyIsolated);
  } catch {
    return null;
  }
}

function estimateEntryBytes(cacheKey: string, hit: CachedCjsTransform | null): number {
  let bytes = ENTRY_OVERHEAD_BYTES + cacheKey.length * 2;
  if (hit !== null) {
    if (hit.source !== undefined) bytes += hit.source.length * 2;
    if (hit.dynamicImportHelperName !== undefined) bytes += hit.dynamicImportHelperName.length * 2;
    if (hit.functionHelperName !== undefined) bytes += hit.functionHelperName.length * 2;
    if (hit.globalKeyHelperName !== undefined) bytes += hit.globalKeyHelperName.length * 2;
  }
  return bytes;
}

function drainWarmQueue(): void {
  warmScheduled = false;
  const state = warmState();
  if (state === 'stop' || totalCjsEntries >= MAX_TOTAL_CJS_ENTRIES) {
    warmQueue.length = 0;
    queuedKeys.clear();
    return;
  }
  if (state === 'pause') return;
  const item = warmQueue.shift();
  if (item === undefined) return;
  queuedKeys.delete(item.queueKey);
  if (!item.parsed.cjsCache.has(item.cacheKey)) {
    const e = item.parsed.index.get(item.origin);
    if (
      e !== undefined &&
      !e.dir &&
      e.link === undefined &&
      e.bytes.byteLength <= MAX_CJS_FILE_BYTES
    ) {
      const computed = classifyAndTransformTemplateJs(e.bytes, item.origin, item.scope);
      const cost = estimateEntryBytes(item.cacheKey, computed);
      if (totalCjsEntries < MAX_TOTAL_CJS_ENTRIES && totalCjsBytes + cost <= MAX_TOTAL_CJS_BYTES) {
        item.parsed.cjsCache.set(item.cacheKey, computed);
        totalCjsEntries += 1;
        totalCjsBytes += cost;
      }
    }
  }
  if (warmQueue.length > 0 && !warmScheduled && warmState() === 'run') {
    warmScheduled = true;
    setImmediate(drainWarmQueue);
  }
}

/** Resume draining queued template CJS transforms after a brief settle pause. */
export function resumeTemplateWarm(): void {
  if (warmQueue.length > 0 && !warmScheduled && warmState() === 'run') {
    warmScheduled = true;
    setImmediate(drainWarmQueue);
  }
}

/** Build the per-call synchronous host callbacks for `stored` (cooperative async index on first use). */
export async function templateHostCallbacks(
  stored: StoredTemplate,
  maxFsBytes: number,
  getWarmState: () => 'run' | 'pause' | 'stop' = () => 'run',
): Promise<{
  readonly longest: number;
  readonly slack: number;
  readonly callbacks: Record<string, ivm.Callback>;
}> {
  warmState = getWarmState;
  const parsed = await getParsed(stored);
  const { index, dirCache, cjsCache } = parsed;
  const tplId = templateIds.get(parsed) as number;
  const maxLen = index.longest;
  // Every UTF-16 code unit in a layered state path costs ≥ 10 bytes (2 record + 8 PATH_COST), so
  // any canonical path admitted by `readLayeredState(..., { maxBytes: maxFsBytes })` fits here.
  const maxWeightPath = Math.max(maxLen, Math.floor(maxFsBytes / 10));

  const validPath = (p: unknown): p is string => typeof p === 'string' && p.length <= maxLen;

  const meta = guard(
    'meta',
    (
      path: unknown,
    ): readonly [boolean, number, number, string | null, number, number, number, number] | null => {
      if (!validPath(path)) return null;
      const e = index.get(path);
      if (e === undefined) return null;
      return [
        e.dir,
        e.bytes.byteLength,
        e.mode,
        e.link ?? null,
        e.mtimeMs,
        e.atimeMs,
        e.ctimeMs,
        e.birthtimeMs,
      ];
    },
  );

  const dir = guard('dir', (path: unknown): DirRow => {
    if (!validPath(path)) return EMPTY_ARRAY;
    let cached = dirCache.get(path);
    if (cached !== undefined) return cached;
    const target = index.get(path);
    if (target === undefined || !target.dir) return EMPTY_ARRAY;
    const names = index.children(path);
    if (names.length === 0) {
      cached = EMPTY_ARRAY;
    } else {
      const flat: (string | number | boolean | null)[] = [];
      const prefix = path === '/' ? '/' : `${path}/`;
      for (let i = 0; i < names.length; i++) {
        const name = names[i] as string;
        const e = index.get(`${prefix}${name}`);
        if (e === undefined) continue;
        flat.push(
          name,
          e.dir,
          e.bytes.byteLength,
          e.mode,
          e.link ?? null,
          e.mtimeMs,
          e.atimeMs,
          e.ctimeMs,
          e.birthtimeMs,
        );
      }
      cached = flat;
    }
    dirCache.set(path, cached);
    return cached;
  });

  const read = guard('read', (path: unknown): Uint8Array => {
    if (!validPath(path)) refuse('invalid path');
    const e = index.get(path);
    if (e === undefined || e.dir || e.link !== undefined) refuse('not a file');
    const copy = new Uint8Array(e.bytes.byteLength);
    copy.set(e.bytes);
    return copy;
  });

  const readRange = guard(
    'readRange',
    (path: unknown, position: unknown, length: unknown): Uint8Array => {
      if (
        !validPath(path) ||
        typeof position !== 'number' ||
        typeof length !== 'number' ||
        !Number.isSafeInteger(position) ||
        !Number.isSafeInteger(length) ||
        position < 0 ||
        length < 0
      ) {
        refuse('invalid range');
      }
      const e = index.get(path);
      if (e === undefined || e.dir || e.link !== undefined) refuse('not a file');
      const start = Math.min(position, e.bytes.byteLength);
      const end = Math.min(e.bytes.byteLength, start + length);
      const copy = new Uint8Array(end - start);
      copy.set(e.bytes.subarray(start, end));
      return copy;
    },
  );

  const weight = guard('weight', (origin: unknown, path: unknown): number => {
    if (!validPath(origin) || typeof path !== 'string' || path.length > maxWeightPath) {
      refuse('invalid weight args');
    }
    if (index.get(origin) === undefined) refuse('unknown origin');
    return index.weight(origin, path);
  });

  const cjs = guard(
    'cjs',
    (
      origin: unknown,
      scopeType: unknown,
    ): {
      readonly kind: 'cjs' | 'esm';
      readonly source?: string;
      readonly dynamicImportHelperName?: string;
      readonly functionHelperName?: string;
      readonly globalKeyHelperName?: string;
      readonly validated?: boolean;
    } | null => {
      if (!validPath(origin)) return null;
      const scope = scopeType === 'commonjs' ? 'commonjs' : undefined;
      const cacheKey = `${scope === 'commonjs' ? 'c' : 'a'}\0${origin}`;
      const hit = cjsCache.get(cacheKey);
      if (hit === undefined) {
        if (
          warmState() !== 'stop' &&
          totalCjsEntries < MAX_TOTAL_CJS_ENTRIES &&
          totalCjsBytes < MAX_TOTAL_CJS_BYTES &&
          warmQueue.length < MAX_WARM_QUEUE
        ) {
          const queueKey = `${tplId}\0${cacheKey}`;
          if (!queuedKeys.has(queueKey)) {
            const e = index.get(origin);
            if (
              e !== undefined &&
              !e.dir &&
              e.link === undefined &&
              e.bytes.byteLength <= MAX_CJS_FILE_BYTES
            ) {
              queuedKeys.add(queueKey);
              warmQueue.push({ parsed, origin, scope, cacheKey, queueKey });
              if (!warmScheduled && warmState() === 'run') {
                warmScheduled = true;
                setImmediate(drainWarmQueue);
              }
            }
          }
        }
        return null;
      }
      if (hit === null) return null;
      if (hit.kind === 'esm') return { kind: 'esm' };
      return {
        kind: 'cjs',
        ...(hit.source === undefined ? {} : { source: hit.source }),
        dynamicImportHelperName: hit.dynamicImportHelperName,
        functionHelperName: hit.functionHelperName,
        globalKeyHelperName: hit.globalKeyHelperName,
        validated: hit.source !== undefined && hit.validated === true,
      };
    },
  );

  return {
    longest: index.longest,
    slack: index.slack,
    callbacks: {
      meta: new ivm.Callback(meta),
      dir: new ivm.Callback(dir),
      read: new ivm.Callback(read),
      readRange: new ivm.Callback(readRange),
      weight: new ivm.Callback(weight),
      cjs: new ivm.Callback(cjs),
    },
  };
}
