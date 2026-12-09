// `docs/public/compat/README.md` index (split from `cli.js`, file-size ratchet).
export function renderReadme(legend) {
  return `# Compatibility matrices

These files are the public claim surface for rifty compatibility. Treat missing areas as
undocumented, not supported. The point is honest fit: tested support, visible caveats, and loud
unsupported rows.

Each markdown here cites the covering tests in \`tests/conformance/\` and \`tests/integration/\` for a
Node-compatible area. \`fs.md\`/\`streams.md\`/\`http.md\`/\`zlib.md\`/\`git.md\`/\`esbuild-js-api.md\`/\`lightningcss.md\`/\`sass-embedded.md\`/\`vite-command.md\` are rendered by \`pnpm compat:generate\`
from static inventories whose cited test files are existence-checked, not re-run — deriving statuses
from test RESULTS is tracked in \`docs/backlog/toolchain-build/compat-matrix-test-result-sink\`.

- [modules.md](./modules.md) — M2 (Modules)
- [buffer.md](./buffer.md) — \`Buffer\` polyfill (\`@riftydev/io\`)
- [fs.md](./fs.md) — \`node:fs\` runtime VFS subset
- [streams.md](./streams.md) — \`node:stream\` subset
- [http.md](./http.md) — \`node:http\` / browser-local port registry subset
- [crypto.md](./crypto.md) — \`node:crypto\` sync subset: hash cores (sha1/sha256/md5/sha384/sha512) + HMAC, random; ciphers/KDF/sign absent
- [zlib.md](./zlib.md) — \`node:zlib\` web-compression-backed async subset (ADR-0159)
- [ts-language-service.md](./ts-language-service.md) — in-browser \`ts.LanguageService\` over the VFS (\`@riftydev/ts-language-service\`, ADR-0166)
- [package-tooling.md](./package-tooling.md) — real package CLIs in the browser shell (Prettier, ESLint, typed \`typescript-eslint\`)
- [esbuild-js-api.md](./esbuild-js-api.md) — direct CJS/ESM and Vite 7.3.6 share exact registry-owned esbuild 0.28.0 over guest VFS; CLI and D4 gaps stay loud (ADR-0226/0308/0311)
- [lightningcss.md](./lightningcss.md) — COI range twin over upstream lightningcss-wasm (parity vs native Node 24; \`projectRoot\` hash ceiling), no-COI exact 1.32.0; node-entry/version/acquisition refusals, missing CLI/types (ADR-0543/0361/0371)
- [sass-embedded.md](./sass-embedded.md) — exact sass-embedded 1.100.0 facade over the exact pure-JS Sass twin; direct construction, initialized-compiler reflection, CLI/watch/types gaps, and the sync-importer divergence stay visible (ADR-0344)
- [git.md](./git.md) — git over the VFS (isomorphic-git, ADR-0167); offline-faithful porcelain + smart-HTTP network ceiling
- [vite-command.md](./vite-command.md) — playground \`vite\` command through the installed \`.bin\` CLI (ADR-0174)
- [vitest.md](./vitest.md) — \`vitest run\` for exactly vitest 4.1.11 on Vite 8.4.1 in the browser shell (COI), both pools; unclaimed modes and versions stay loud or ⚠️
- [shell.md](./shell.md) — \`@riftydev/shell\` command language: a bash subset; heredoc, compound commands and \`$(…)\` stay loud, fd redirects and other divergences ⚠️
- [process.md](./process.md) — process lifecycle / event-loop drain + the drain-cap divergence (ADR-0152); the terminal \`node <file>\` command + its gaps (ADR-0155/0157)
- [isolate-host.md](./isolate-host.md) — \`@riftydev/isolate-host\` \`runCode\` in a V8 isolate (ADR-0557): parity corpus, limits, declared ceilings; custom embedders of \`@riftydev/isolate-guest\` (ADR-0558)
- [wasi.md](./wasi.md) — WASI preview1 syscall surface (\`@riftydev/runtime-wasi\`)
- [incompatible-packages.md](./incompatible-packages.md) — packages rifty can't run (native deps)
- (sqlite.md — coming with the \`node:sqlite\` \`DatabaseSync\` shim, ADR-0065)
- [Browser versions, modes, persistence and executed evidence](browsers.md)

${legend}
`;
}
