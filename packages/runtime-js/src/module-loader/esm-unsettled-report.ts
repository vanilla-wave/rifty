/**
 * Node's unsettled top-level await warnings (ADR-0594): V8
 * `GetStalledTopLevelAwaitMessages` from the entry — a module suspended in its own
 * body is reported, else its static imports are searched, each module once — each
 * printed as Node's `GetErrorSource` + `FormatErrorMessage` (empty reason).
 */
import { parse as acornParse } from 'acorn';
import { fileURLFromResolvedPath } from '../internal/posix-file-url.ts';
import { currentJob } from './esm-job-state.ts';
import type { EsmJob, EsmLoaderDeps } from './esm-job-types.ts';
import { isLineTerminator, topLevelAwaitSites } from './esm-tla-sites.ts';

/** Node's `kUnderlineBufsize`. */
const UNDERLINE_BUFSIZE = 1020;
const encoder = new TextEncoder();

/** The warnings for the entry `root`'s stalled modules, concatenated; '' when none is. */
export function unsettledTopLevelAwaitWarnings(root: EsmJob, deps: EsmLoaderDeps): string {
  let text = '';
  const visited = new Set<EsmJob>();
  const visit = (job: EsmJob): void => {
    if (job.phase === 'evaluating' && job.awaitSite !== undefined) {
      text += warning(job, job.awaitSite);
      return;
    }
    for (const dependency of job.prepared?.dependencies ?? []) {
      if (dependency.resolved.kind !== 'esm') continue;
      const record = deps.registry.get(dependency.resolved.id);
      const child = record === undefined ? undefined : currentJob(record, deps);
      if (child === undefined || visited.has(child)) continue;
      visited.add(child);
      visit(child);
    }
  };
  visit(root);
  return text;
}

function warning(job: EsmJob, site: number): string {
  const source = job.prepared?.source ?? '';
  // The rewrite parsed this text (or the same text with wrapped global keys: same sites).
  const program = acornParse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    allowAwaitOutsideFunction: true,
    allowHashBang: true,
  });
  const position = topLevelAwaitSites(program, source)[site]?.position;
  if (position === undefined)
    throw new Error(`internal: no await site ${site} in ${job.resolved.id}`);
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < position; i++) {
    const code = source.charCodeAt(i);
    if (!isLineTerminator(code)) continue;
    if (code === 0x0d && source.charCodeAt(i + 1) === 0x0a) i++;
    line++;
    lineStart = i + 1;
  }
  let lineEnd = lineStart;
  while (lineEnd < source.length && !isLineTerminator(source.charCodeAt(lineEnd))) lineEnd++;
  const sourceLine = source.slice(lineStart, lineEnd);
  const url = fileURLFromResolvedPath(job.resolved.id).href;
  return `Warning: Detected unsettled top-level await at ${url}:${line}\n${sourceLine}\n${underline(sourceLine, position - lineStart)}\n\n\n`;
}

/** Node indexes the UTF-8 line by the UTF-16 column; one caret (V8's range for an await). */
function underline(sourceLine: string, start: number): string {
  const bytes = encoder.encode(sourceLine);
  const end = start + 1;
  if (end > bytes.length) return '';
  let text = '';
  for (let i = 0; i < start; i++) {
    if (bytes[i] === 0 || text.length >= UNDERLINE_BUFSIZE) break;
    text += bytes[i] === 0x09 ? '\t' : ' ';
  }
  for (let i = start; i < end; i++) {
    if (bytes[i] === 0 || text.length >= UNDERLINE_BUFSIZE) break;
    text += '^';
  }
  return `${text}\n`;
}
