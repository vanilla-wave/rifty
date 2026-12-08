// A CommonJS dependency (esbuild's package) left external and imported lazily.
export const lazy = (): Promise<unknown> => import('esbuild');
