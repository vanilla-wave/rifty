import type { Plugin } from 'esbuild';

/** The four replacements; the build fails when one is not met. */
export const nodeStreamCore: Plugin;
/** `runtime-js/src/builtins/stream.ts` without its load-time assembly; throws unless it is there once. */
export function withoutAssembly(text: string): string;
/** The generated module's text as one strict expression; throws unless its export is there once. */
export function coreExpression(text: string): string;
/** `bundle` with the generated core in place of the mark; throws unless the mark is there once. */
export function withStreamCore(bundle: string): string;
