/**
 * Host-realm `vm` script offsets (ADR-0450). A script with a non-zero
 * `lineOffset` / `columnOffset` is evaluated under a `sourceURL` identity that
 * carries its offsets and filename; the realm's `Error.prepareStackTrace`
 * owner (ADR-0581, `internal/error-stack-hook.ts`) then hands every stack hook
 * (guest or default) CallSites projected to Node's positions (`callsite-projection.ts`).
 */
import { installStackProjection } from '../../internal/error-stack-hook.ts';
import { SCHEME, encodeFilename } from './callsite-projection.ts';
import { frozenErrorGap, ownSourceURL } from './own-source-url.ts';

const DEFAULT_FILENAME = 'evalmachine.<anonymous>';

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
  if (!installStackProjection()) throw frozenErrorGap('prepareStackTrace');
  const ownPart = own === undefined ? '' : `/${encodeFilename(own)}`;
  return `${SCHEME}${lineOffset}/${columnOffset}/${encodeFilename(plain ?? DEFAULT_FILENAME)}${ownPart}`;
}
