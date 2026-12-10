/**
 * Node-entry worker bootstrap (Opt-Y, ADR-0137) — the `kind:'url'` entry the kernel
 * `import()`s and awaits; the program runs in `node-entry-main.ts`.
 *
 * Why two modules: a lazy chunk of this bundle (the shell `exec`/`sh -c` loads) imports
 * the bundle's shared code. Were the program this entry's own top-level await, that
 * chunk would wait for the entry module — the program — to finish: `exec` never calls
 * back in a production build (dev serves one module graph). The main module has no
 * top-level await, so it is evaluated before the program starts.
 */

const { runNodeEntryBootstrap } = await import('./node-entry-main.ts');
await runNodeEntryBootstrap();

export {};
