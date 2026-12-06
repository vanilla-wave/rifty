import type { Plugin } from 'esbuild';

/** The replacements; the build fails when one is not met. */
export const nodeStreamCore: Plugin;
/** `runtime-js/src/builtins/stream.ts` without its load-time assembly; throws unless it is there once. */
export function withoutAssembly(text: string): string;
/** `runtime-js/src/builtins/fs.ts` whose descriptors know their file; throws unless its anchor is there once. */
export function withOpenedFile(text: string): string;
/** `runtime-js/src/builtins/fs-fd.ts` where a descriptor whose file was replaced has lost it; the same. */
export function withLostFile(text: string): string;
/** The generated module's text as one strict expression; throws unless its export is there once. */
export function coreExpression(text: string): string;
/** `bundle` with the generated core in place of the mark; throws unless the mark is there once. */
export function withStreamCore(bundle: string): string;
