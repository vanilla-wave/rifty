# esbuild: class-field lowering into a computed `get ["constructor"]()`

Node v24.16.0 `lib/internal/errors.js` builds `class NodeError extends Base { code = key; constructor(…) { super(…) } get ["constructor"]() { return Base } }`.
Lowering class fields (any target below ES2022) esbuild treats the computed `"constructor"` getter as
the constructor and puts its `__super` wrapper (with `super(...args)`) into the getter:
`SyntaxError: 'super' keyword unexpected here`. `repro.mjs` → `output-esbuild-0.28.0.txt` (esbuild
0.28.0; Vite 5.4.21's bundled 0.21.5 gives the same, measured 2026-11-29). Hit in rifty by Vite's
dev pre-bundle (target es2020) of a graph reaching `@riftydev/io` (ADR-0580). Not filed upstream.
