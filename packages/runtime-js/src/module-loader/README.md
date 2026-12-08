# module-loader — CJS/ESM loading over the VFS

`createModuleLoader` (`loader.ts`): Node's resolution (`resolver*.ts`, `tsconfig-*`), one module
registry (`registry.ts`, ADR-0325), CommonJS (`cjs*.ts`) and ES module jobs (`esm*.ts`), their
interop and `require(esm)` (`interop.ts`, `cjs-interop-authority.ts`, `require-esm-refusal.ts`),
`import.meta`, source maps, and the source rewrites module code runs through: `import()`
routing, `Function`-constructor routing and its load-time ceilings (`function-*.ts`,
`direct-eval-import.ts`, `global-write-key.ts`; ADR-0171, ADR-0444).

Belongs here: what decides which module a specifier names, how its source (a file or `node -e`
text, `node-eval-typescript.ts`) is compiled and evaluated, and what its code sees as module
scope. Doesn't: builtin module surfaces (→ `../builtins`), `node:vm` realms (→ `../builtins/vm`).
