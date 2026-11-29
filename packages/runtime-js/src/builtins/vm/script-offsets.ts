/**
 * Host-realm `vm` script offsets (ADR-0450). A script with a non-zero
 * `lineOffset` / `columnOffset` is evaluated under a `sourceURL` identity that
 * carries its offsets and filename; the realm's `Error.prepareStackTrace`
 * owner (ADR-0581, `internal/error-stack-hook.ts`) then hands every stack hook
 * (guest or default) CallSites projected to Node's positions by {@link projectTrace}.
 */
import { installStackProjection } from '../../internal/error-stack-hook.ts';
import { runtimeProxy } from '../../internal/proxy-identity.ts';
import { frozenErrorGap, ownSourceURL } from './own-source-url.ts';

interface CallSiteLike {
  getScriptNameOrSourceURL(): unknown;
  getLineNumber(): number | null;
  getColumnNumber(): number | null;
  getEnclosingLineNumber(): number | null;
  getEnclosingColumnNumber(): number | null;
  toString(): string;
}

interface ScriptIdentity {
  readonly url: string;
  readonly filename: string;
  /** Rendered name: the script's own `sourceURL`, else the filename. */
  readonly name: string;
  /** Line/column getters and rendering; V8 drops them under an own `sourceURL`. */
  readonly lineOffset: number;
  readonly columnOffset: number;
  /** Enclosing getters; V8 keeps them under an own `sourceURL`. */
  readonly enclosingLineOffset: number;
  readonly enclosingColumnOffset: number;
}

const SCHEME = 'rifty-vm://';
const IDENTITY_RE = /^rifty-vm:\/\/(-?\d+)\/(-?\d+)\/([A-Za-z0-9._%-]*)(?:\/([A-Za-z0-9._%-]+))?$/;
const DEFAULT_FILENAME = 'evalmachine.<anonymous>';

const projectedSites = new WeakSet<object>();

/**
 * `sourceURL` to append to a host-realm script: none when the code names
 * itself (V8 keeps its own), the filename itself for zero offsets (today's
 * shape), else an offset identity — which installs the projection and carries
 * the script's own name. An identity-shaped name is wrapped too, so a guest
 * name is never read back as offsets.
 */
export function hostScriptSourceURL(
  code: string,
  filename: string | undefined,
  lineOffset: number,
  columnOffset: number,
): string | undefined {
  const own = ownSourceURL(code);
  const plain = filename === undefined ? undefined : String(filename);
  if (lineOffset === 0 && columnOffset === 0) {
    if (own !== undefined && !own.startsWith(SCHEME)) return undefined;
    if (own === undefined && !plain?.startsWith(SCHEME)) return plain || undefined;
  }
  if (!installStackProjection(projectTrace)) throw frozenErrorGap('prepareStackTrace');
  const ownPart = own === undefined ? '' : `/${encodeFilename(own)}`;
  return `${SCHEME}${lineOffset}/${columnOffset}/${encodeFilename(plain ?? DEFAULT_FILENAME)}${ownPart}`;
}

/** A trace with every offset-identity CallSite handed out as its projection. */
export function projectTrace(trace: unknown): unknown {
  if (!Array.isArray(trace)) return trace;
  let projected: unknown[] | undefined;
  for (let index = 0; index < trace.length; index++) {
    const site: unknown = trace[index];
    const next = projectCallSite(site);
    if (next === site) continue;
    projected ??= Array.from(trace);
    projected[index] = next;
  }
  return projected ?? trace;
}

function projectCallSite(site: unknown): unknown {
  if (typeof site !== 'object' || site === null || projectedSites.has(site)) return site;
  const callSite = site as CallSiteLike;
  if (typeof callSite.getScriptNameOrSourceURL !== 'function') return site;
  const identity = parseIdentity(callSite.getScriptNameOrSourceURL());
  if (!identity) return site;
  const proxy = runtimeProxy(callSite, projectionHandler(identity));
  projectedSites.add(proxy);
  return proxy;
}

function projectionHandler(identity: ScriptIdentity): ProxyHandler<CallSiteLike> {
  return {
    get(target, key) {
      switch (key) {
        case 'getLineNumber':
          return () => shiftLine(identity.lineOffset, target.getLineNumber());
        case 'getColumnNumber':
          return () =>
            shiftColumn(identity.columnOffset, target.getLineNumber(), target.getColumnNumber());
        case 'getEnclosingLineNumber':
          return () => shiftLine(identity.enclosingLineOffset, target.getEnclosingLineNumber());
        case 'getEnclosingColumnNumber':
          return () =>
            shiftColumn(
              identity.enclosingColumnOffset,
              target.getEnclosingLineNumber(),
              target.getEnclosingColumnNumber(),
            );
        case 'getScriptNameOrSourceURL':
          return () => identity.name;
        case 'getEvalOrigin':
          return () => identity.filename;
        case 'toString':
          return () => projectedToString(identity, target);
      }
      const value: unknown = Reflect.get(target, key, target);
      // CallSite natives check their receiver: bind them to the real CallSite.
      return typeof value === 'function' && key !== 'constructor' ? value.bind(target) : value;
    },
  };
}

// Node: line + lineOffset; column + columnOffset on physical line 1 only;
// getters return null for a shifted value <= 0.
function shiftLine(lineOffset: number, line: number | null): number | null {
  if (typeof line !== 'number') return line;
  const shifted = line + lineOffset;
  return shifted > 0 ? shifted : null;
}

function shiftColumn(
  columnOffset: number,
  line: number | null,
  column: number | null,
): number | null {
  if (typeof column !== 'number') return column;
  const shifted = column + (line === 1 ? columnOffset : 0);
  return shifted > 0 ? shifted : null;
}

/** Native serialization with the identity location rewritten; zero omitted, negatives printed. */
function projectedToString(identity: ScriptIdentity, target: CallSiteLike): string {
  const text = String(target.toString());
  const line = target.getLineNumber();
  const column = target.getColumnNumber();
  const raw = `${identity.url}:${line}:${column}`;
  const at = text.lastIndexOf(raw);
  // Unknown shape: keep the visible identity rather than guess a position.
  if (typeof line !== 'number' || typeof column !== 'number' || at < 0) return text;
  const shiftedLine = line + identity.lineOffset;
  const shiftedColumn = column + (line === 1 ? identity.columnOffset : 0);
  let location = identity.name || '<anonymous>';
  if (shiftedLine !== 0) {
    location += `:${shiftedLine}`;
    if (shiftedColumn !== 0) location += `:${shiftedColumn}`;
  }
  return text.slice(0, at) + location + text.slice(at + raw.length);
}

function parseIdentity(url: unknown): ScriptIdentity | undefined {
  if (typeof url !== 'string' || !url.startsWith(SCHEME)) return undefined;
  const match = IDENTITY_RE.exec(url);
  if (!match) return undefined;
  const lineOffset = Number(match[1]);
  const columnOffset = Number(match[2]);
  const filename = decodeFilename(match[3] ?? '');
  const own = match[4] === undefined ? undefined : decodeFilename(match[4]);
  return {
    url,
    filename,
    name: own ?? filename,
    lineOffset: own === undefined ? lineOffset : 0,
    columnOffset: own === undefined ? columnOffset : 0,
    enclosingLineOffset: lineOffset,
    enclosingColumnOffset: columnOffset,
  };
}

// `sourceURL` values end at whitespace: keep [A-Za-z0-9._-],
// escape every other UTF-16 unit (lone surrogates included). No raw `/`, so an
// owner bypass never renders a plausible `/path:line:col`.
function encodeFilename(filename: string): string {
  return filename.replace(/[^A-Za-z0-9._-]/g, (char) => {
    const code = char.charCodeAt(0);
    return code < 0x100
      ? `%${code.toString(16).toUpperCase().padStart(2, '0')}`
      : `%u${code.toString(16).toUpperCase().padStart(4, '0')}`;
  });
}

function decodeFilename(encoded: string): string {
  return encoded.replace(/%u([0-9A-F]{4})|%([0-9A-F]{2})/g, (_, wide?: string, narrow?: string) =>
    String.fromCharCode(Number.parseInt(wide ?? narrow ?? '', 16)),
  );
}
